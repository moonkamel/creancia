import type { ISODate } from '@/domain/types';
import { recordAudit } from '@/server/audit';
import { findBoss } from '@/server/boss';
import { prisma } from '@/server/db';
import type { MailTransport } from '@/server/mail/transport';
import { sendSyncAlert, type PaymentSource } from '@/server/reminders/notify';

const HOUR_MS = 60 * 60 * 1000;
/** Ancienneté maximale de la dernière lecture avant tout envoi à un client. Une banque n'est pas relue chaque heure. */
const MAX_AGE_HOURS: Record<PaymentSource, number> = { STRIPE: 24, FACTURATION: 24, BANQUE: 48 };

/** Entreprises dont une source de paiements n'a pas été relue récemment. */
export async function staleSources(now: Date): Promise<Map<string, PaymentSource[]>> {
  const old = (s: PaymentSource) => {
    const lt = new Date(now.getTime() - MAX_AGE_HOURS[s] * HOUR_MS);
    return { lt };
  };
  const [stripe, invoicing, bank] = await Promise.all([
    prisma.organisation.findMany({
      where: { stripeAccountId: { not: null }, stripeChargesEnabled: true, OR: [{ stripeSyncedAt: null }, { stripeSyncedAt: old('STRIPE') }] }, select: { id: true },
    }),
    prisma.invoicingLink.findMany({ where: { OR: [{ syncedAt: null }, { syncedAt: old('FACTURATION') }] }, select: { organisationId: true } }),
    prisma.bankLink.findMany({ where: { connectedAt: { not: null }, OR: [{ syncedAt: null }, { syncedAt: old('BANQUE') }] }, select: { organisationId: true } }),
  ]);
  const result = new Map<string, PaymentSource[]>();
  const add = (id: string, s: PaymentSource) => result.set(id, [...(result.get(id) ?? []), s]);
  stripe.forEach((o) => add(o.id, 'STRIPE'));
  invoicing.forEach((l) => add(l.organisationId, 'FACTURATION'));
  bank.forEach((l) => add(l.organisationId, 'BANQUE'));
  return result;
}

/** Réserve l'alerte du jour ; false si elle est déjà partie. */
async function claim(orgId: string, source: PaymentSource, today: ISODate | null): Promise<boolean> {
  const org = { organisationId: orgId };
  // Connectée du jour : la première lecture peut être encore en cours, ce n'est pas une panne.
  const notToday = today ? { OR: [{ alertedOn: null }, { alertedOn: { not: today } }], connectedAt: { lt: new Date(`${today}T00:00:00Z`) } } : {};
  if (source === 'BANQUE') return (await prisma.bankLink.updateMany({ where: { ...org, ...notToday }, data: { alertedOn: today } })).count > 0;
  if (source === 'FACTURATION') return (await prisma.invoicingLink.updateMany({ where: { ...org, ...notToday }, data: { alertedOn: today } })).count > 0;
  const { count } = await prisma.organisation.updateMany({
    where: { id: orgId, ...(today ? { OR: [{ stripeSyncAlertedOn: null }, { stripeSyncAlertedOn: { not: today } }] } : {}) }, data: { stripeSyncAlertedOn: today },
  });
  return count > 0;
}

/** Prévient le dirigeant, une fois par jour et par source. */
export async function alertStaleSources(orgId: string, sources: PaymentSource[], today: ISODate, transport: MailTransport): Promise<void> {
  for (const source of sources) {
    if (!(await claim(orgId, source, today))) continue;
    const boss = await findBoss(orgId);
    if (!boss) continue;
    try {
      await sendSyncAlert(transport, boss.email, source);
    } catch (e) {
      await claim(orgId, source, null);
      await recordAudit(orgId, 'creancia', 'notification.echec', { quoi: `${source.toLowerCase()}.synchro`, erreur: (e as Error).message });
    }
  }
}
