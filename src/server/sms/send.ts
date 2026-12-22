import { randomBytes } from 'node:crypto';
import { todayParis } from '@/domain/dates';
import { normalizeMobile } from '@/domain/phone';
import { smsAllowedAt, smsSender, smsText } from '@/domain/sms';
import { Prisma } from '@/generated/prisma/client';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { appUrl } from '@/server/debtor/notify';
import { InvoiceBusyError, withInvoiceLock } from '@/server/lock';
import { UncertainSendError } from '@/server/mail/transport';
import { staleSources } from '@/server/payments/freshness';
import { blockFor, loadInvoiceState, outstandingOf } from '@/server/reminders/state';
import { debtorLink } from '@/server/tokens';
import type { SmsTransport } from './transport';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Le SMS suit une relance par e-mail restée sans effet : ni le même jour, ni longtemps après. */
const AFTER_DAYS = { min: 2, max: 6 };
/** Un même numéro ne reçoit pas plus d'un SMS par semaine, quel que soit le nombre de factures. */
const SAME_PHONE_DAYS = 7;
/** Plafond par entreprise et par période de 30 jours : chaque SMS a un coût. */
export const SMS_MONTHLY_LIMIT = 50;
/** Durée du lien court, comme celle de l'espace du client. */
const LINK_DAYS = 60;

/** Partis, ou peut-être partis : un échec incertain garde sa date d'envoi et compte comme un SMS reçu. */
const maybeSent = { OR: [{ status: { not: 'ECHEC' as const } }, { sentAt: { not: null } }] };

export const smsSentLately = (orgId: string, now: Date) =>
  prisma.smsMessage.count({ where: { organisationId: orgId, ...maybeSent, createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } } });

/** Complète par SMS les relances envoyées il y a quelques jours. Un SMS au plus par relance, jamais renvoyé. */
export async function sendReminderSms(now: Date, transport: SmsTransport): Promise<{ sent: number; failed: number }> {
  const report = { sent: 0, failed: 0 };
  if (!smsAllowedAt(now)) return report;
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const messages = await prisma.message.findMany({
    where: {
      status: 'ENVOYE', kind: { in: ['RELANCE', 'RELANCE_FERME'] }, sentAt: { gte: ago(AFTER_DAYS.max), lte: ago(AFTER_DAYS.min) },
      sms: null, organisation: { smsEnabled: true }, invoice: { client: { phone: { not: null } } },
    },
    select: { id: true, invoiceId: true, organisationId: true, sentAt: true },
    orderBy: { sentAt: 'asc' },
  });
  const stale = await staleSources(now);
  for (const m of messages) {
    if (stale.has(m.organisationId)) continue;
    try {
      const outcome = await withInvoiceLock(m.invoiceId, () => sendOne(m, now, transport));
      if (outcome) report[outcome]++;
    } catch (e) {
      if (!(e instanceof InvoiceBusyError)) {
        console.error('[sms]', m.id, (e as Error).message);
        report.failed++;
      }
    }
  }
  return report;
}

async function sendOne(m: { id: string; invoiceId: string; organisationId: string; sentAt: Date | null }, now: Date, transport: SmsTransport) {
  const s = await loadInvoiceState(m.invoiceId);
  if (!s || blockFor(s) || s.dueDate >= todayParis(now)) return null;
  if (s.messages.some((x) => x.sentAt && x.sentAt > m.sentAt!)) return null; // une relance plus récente est partie
  const phone = normalizeMobile(s.client.phone);
  if (!phone) return null;
  const since = new Date(now.getTime() - SAME_PHONE_DAYS * DAY_MS);
  if (await prisma.smsMessage.count({ where: { phone, organisationId: m.organisationId, ...maybeSent, createdAt: { gte: since } } })) return null;
  if ((await smsSentLately(m.organisationId, now)) >= SMS_MONTHLY_LIMIT) return null;

  const code = randomBytes(9).toString('base64url');
  const text = smsText({ orgName: s.organisation.name, number: s.number, outstanding: outstandingOf(s), dueDate: s.dueDate, url: appUrl(`/s/${code}`) });
  let row;
  try {
    // Enregistré avant l'envoi : une interruption laisse une trace et interdit un second SMS.
    row = await prisma.smsMessage.create({ data: { organisationId: m.organisationId, invoiceId: s.id, messageId: m.id, phone, text, code, createdAt: now } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
    throw e;
  }
  try {
    const { id } = await transport.send({ to: phone, sender: smsSender(s.organisation.name), text });
    await prisma.smsMessage.update({ where: { id: row.id }, data: { status: 'ENVOYE', sentAt: now, providerId: id || null } });
    await recordAudit(m.organisationId, 'creancia', 'sms.envoye', { smsId: row.id, invoiceId: s.id });
    return 'sent' as const;
  } catch (e) {
    const error = `${(e as Error).message}${e instanceof UncertainSendError ? '. Il est peut-être parti : il ne sera pas renvoyé.' : ''}`.slice(0, 300);
    await prisma.smsMessage.update({ where: { id: row.id }, data: { status: 'ECHEC', error, sentAt: e instanceof UncertainSendError ? now : null } });
    await recordAudit(m.organisationId, 'creancia', 'sms.echec', { smsId: row.id, invoiceId: s.id, erreur: error });
    return 'failed' as const;
  }
}

/** Espace du client visé par un lien court encore valable. L'accès finit avec le lien : l'ouvrir ne le prolonge pas. */
export async function debtorLinkOfSms(code: string, now = new Date()): Promise<string | null> {
  if (!/^[\w-]{12}$/.test(code)) return null;
  const sms = await prisma.smsMessage.findUnique({ where: { code }, select: { invoiceId: true, createdAt: true } });
  return sms && now.getTime() - sms.createdAt.getTime() < LINK_DAYS * DAY_MS ? debtorLink(sms.invoiceId, sms.createdAt) : null;
}
