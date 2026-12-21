import { todayParis } from '@/domain/dates';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import { Prisma } from '@/generated/prisma/client';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { notifyBossPayment } from '@/server/debtor/notify';
import { getTransport, type MailTransport } from '@/server/mail/transport';
import { bossEmail, loadInvoiceState } from '@/server/reminders/state';
import type { PaidSession } from './gateway';

export type RecordOutcome = 'CREE' | 'DEJA_VU' | 'IGNORE';

const ACTOR = 'stripe';

/**
 * Enregistre un paiement Stripe, une seule fois par session Checkout (externalId unique),
 * qu'il arrive par webhook, par la synchronisation ou les deux.
 */
export async function recordStripePayment(accountId: string, s: PaidSession, transport: MailTransport = getTransport()): Promise<RecordOutcome> {
  const org = await prisma.organisation.findUnique({ where: { stripeAccountId: accountId } });
  if (!org) return 'IGNORE';
  const invoice = s.invoiceId ? await prisma.invoice.findFirst({ where: { id: s.invoiceId, organisationId: org.id } }) : null;
  if (!invoice || s.amount <= 0) {
    await recordAudit(org.id, ACTOR, 'stripe.paiement_ignore', { session: s.sessionId, facture: s.invoiceId });
    return 'IGNORE';
  }
  try {
    await prisma.payment.create({
      data: { invoiceId: invoice.id, date: todayParis(s.paidAt), amount: s.amount, source: 'STRIPE', externalId: s.sessionId },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'DEJA_VU';
    throw e;
  }
  await prisma.message.updateMany({
    where: { invoiceId: invoice.id, status: { in: ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] } },
    data: { status: 'ANNULE', cancelReason: BLOCK_LABELS.PAIEMENT_RECU },
  });
  await recordAudit(org.id, ACTOR, 'stripe.paiement', { invoiceId: invoice.id, session: s.sessionId, montant: s.amount, mensualite: s.installmentId });
  const state = await loadInvoiceState(invoice.id);
  const boss = state && bossEmail(state);
  if (state && boss) {
    try {
      await notifyBossPayment(transport, boss, { clientName: state.client.name, invoiceId: invoice.id, invoiceNumber: invoice.number, amount: s.amount });
    } catch (e) {
      await recordAudit(org.id, ACTOR, 'notification.echec', { quoi: 'stripe.paiement', erreur: (e as Error).message });
    }
  }
  return 'CREE';
}
