import { todayParis } from '@/domain/dates';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import { Prisma } from '@/generated/prisma/client';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { notifyBossPayment } from '@/server/debtor/notify';
import { getTransport, type MailTransport } from '@/server/mail/transport';
import { bossEmail, loadInvoiceState } from '@/server/reminders/state';
import type { PaidSession, PaymentGateway } from './gateway';

export type RecordOutcome = 'CREE' | 'DEJA_VU' | 'IGNORE';

const ACTOR = 'stripe';

/**
 * Enregistre un paiement Stripe, une seule fois par session Checkout (externalId unique),
 * qu'il arrive par webhook, par la synchronisation ou les deux.
 */
export async function recordStripePayment(accountId: string, s: PaidSession, transport: MailTransport = getTransport()): Promise<RecordOutcome> {
  const org = await prisma.organisation.findUnique({ where: { stripeAccountId: accountId } });
  if (!org) return 'IGNORE';
  // Vente faite hors Créancia sur le même compte Stripe : rien à voir, rien à journaliser.
  if (!s.invoiceId) return 'IGNORE';
  const invoice = await prisma.invoice.findFirst({ where: { id: s.invoiceId, organisationId: org.id } });
  // Les factures sont en euros : un montant dans une autre devise ne peut pas être déduit tel quel.
  if (!invoice || s.amount <= 0 || s.currency !== 'eur') {
    await recordAudit(org.id, ACTOR, 'stripe.paiement_ignore', { session: s.sessionId, facture: s.invoiceId, devise: s.currency });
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
  await cancelPendingMessages(invoice.id, BLOCK_LABELS.PAIEMENT_RECU);
  // Prélèvement SEPA confirmé : la pause posée pendant son traitement n'a plus lieu d'être.
  const heldBySepa = await prisma.auditEvent.findFirst({
    where: { organisationId: org.id, action: 'stripe.prelevement_en_cours', payload: { path: ['session'], equals: s.sessionId } },
  });
  if (heldBySepa) await prisma.invoice.update({ where: { id: invoice.id }, data: { remindersPaused: false } });
  await recordAudit(org.id, ACTOR, 'stripe.paiement', { invoiceId: invoice.id, session: s.sessionId, montant: s.amount, mensualite: s.installmentId });
  const state = await loadInvoiceState(invoice.id);
  const boss = state && bossEmail(state);
  if (state && boss) {
    try {
      await notifyBossPayment(transport, boss, {
        clientName: state.client.name, invoiceId: invoice.id, invoiceNumber: invoice.number, amount: s.amount,
        procedureOpen: state.procedures.length > 0,
      });
    } catch (e) {
      await recordAudit(org.id, ACTOR, 'notification.echec', { quoi: 'stripe.paiement', erreur: (e as Error).message });
    }
  }
  return 'CREE';
}

/** Fenêtre relue à chaque synchronisation : large (un prélèvement SEPA peut être confirmé jusqu'à 14 jours ouvrés après), l'enregistrement étant idempotent. */
const SYNC_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

/** Relit chez Stripe les paiements des 21 derniers jours de chaque entreprise connectée. */
export async function syncStripe(gateway: PaymentGateway, now: Date, transport: MailTransport = getTransport()): Promise<{ synced: number; failed: number }> {
  const orgs = await prisma.organisation.findMany({ where: { stripeAccountId: { not: null } }, select: { id: true, stripeAccountId: true } });
  const result = { synced: 0, failed: 0 };
  for (const org of orgs) {
    try {
      const sessions = await gateway.listPaidSessions(org.stripeAccountId!, new Date(now.getTime() - SYNC_WINDOW_MS));
      for (const s of sessions) await recordStripePayment(org.stripeAccountId!, s, transport);
      await prisma.organisation.update({ where: { id: org.id }, data: { stripeSyncedAt: now } });
      result.synced++;
    } catch (e) {
      await recordAudit(org.id, ACTOR, 'stripe.synchro_echec', { erreur: (e as Error).message.slice(0, 500) });
      result.failed++;
    }
  }
  return result;
}

const PENDING_STATUSES = ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] as const;
const SEPA_PENDING_LABEL = 'Prélèvement SEPA en cours : relances suspendues';

function cancelPendingMessages(invoiceId: string, reason: string) {
  return prisma.message.updateMany({ where: { invoiceId, status: { in: [...PENDING_STATUSES] } }, data: { status: 'ANNULE', cancelReason: reason } });
}

async function invoiceOfAccount(accountId: string, invoiceId: string | null) {
  if (!invoiceId) return null;
  const org = await prisma.organisation.findUnique({ where: { stripeAccountId: accountId } });
  return org ? prisma.invoice.findFirst({ where: { id: invoiceId, organisationId: org.id } }) : null;
}

/** Prélèvement SEPA validé mais pas encore confirmé : aucune relance tant que la banque n'a pas répondu. */
export async function holdForSepa(accountId: string, sessionId: string, invoiceId: string | null): Promise<void> {
  const invoice = await invoiceOfAccount(accountId, invoiceId);
  if (!invoice) return;
  await prisma.invoice.update({ where: { id: invoice.id }, data: { remindersPaused: true } });
  await cancelPendingMessages(invoice.id, SEPA_PENDING_LABEL);
  await recordAudit(invoice.organisationId, ACTOR, 'stripe.prelevement_en_cours', { invoiceId: invoice.id, session: sessionId });
}

/** Prélèvement SEPA refusé par la banque : les relances reprennent. */
export async function releaseSepaHold(accountId: string, sessionId: string, invoiceId: string | null): Promise<void> {
  const invoice = await invoiceOfAccount(accountId, invoiceId);
  if (!invoice) return;
  const paid = await prisma.payment.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } });
  await prisma.invoice.update({ where: { id: invoice.id }, data: { remindersPaused: false, remindersResumedPaid: paid._sum.amount ?? 0 } });
  await recordAudit(invoice.organisationId, ACTOR, 'stripe.prelevement_echoue', { invoiceId: invoice.id, session: sessionId });
}
