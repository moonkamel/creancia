import { todayParis } from '@/domain/dates';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import { Prisma } from '@/generated/prisma/client';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { notifyBossDebitFailed, notifyBossPayment } from '@/server/debtor/notify';
import { withInvoiceLock } from '@/server/lock';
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
    // Ensemble et sous le verrou de la facture : le paiement remplace le prélèvement en attente et retire les messages prévus.
    await withInvoiceLock(invoice.id, () =>
      prisma.$transaction([
        prisma.payment.create({
          data: { invoiceId: invoice.id, date: todayParis(s.paidAt), amount: s.amount, source: 'STRIPE', externalId: s.sessionId },
        }),
        prisma.sepaHold.deleteMany({ where: { sessionId: s.sessionId } }),
        cancelPendingMessages(invoice.id, BLOCK_LABELS.PAIEMENT_RECU),
      ]),
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'DEJA_VU';
    throw e;
  }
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

/** Un prélèvement signalé pendant la synchronisation peut manquer à la liste déjà lue : on lui laisse un passage. */
const HOLD_GRACE_MS = 10 * 60 * 1000;

/** Relit chez Stripe les paiements des 21 derniers jours de chaque entreprise connectée. */
export async function syncStripe(gateway: PaymentGateway, now: Date, transport: MailTransport = getTransport()): Promise<{ synced: number; failed: number }> {
  const orgs = await prisma.organisation.findMany({ where: { stripeAccountId: { not: null } }, select: { id: true, stripeAccountId: true } });
  const result = { synced: 0, failed: 0 };
  for (const org of orgs) {
    try {
      const accountId = org.stripeAccountId!;
      const since = new Date(now.getTime() - SYNC_WINDOW_MS);
      // Les prélèvements en attente d'abord : celui qui aboutit entre les deux lectures est vu dans la seconde.
      const pending = await gateway.listPendingDebits(accountId, since);
      const sessions = await gateway.listPaidSessions(accountId, since);
      for (const d of pending) await holdForSepa(accountId, d.sessionId, d.invoiceId);
      for (const s of sessions) await recordStripePayment(accountId, s, transport);
      // Ni en attente ni payé chez Stripe : refusé, sans que le webhook nous l'ait dit.
      const settled = await prisma.sepaHold.findMany({
        where: {
          invoice: { organisationId: org.id },
          sessionId: { notIn: pending.map((d) => d.sessionId) },
          createdAt: { lt: new Date(now.getTime() - HOLD_GRACE_MS) },
        },
      });
      for (const h of settled) await releaseSepaHold(accountId, h.sessionId, h.invoiceId, transport);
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

function cancelPendingMessages(invoiceId: string, reason: string) {
  return prisma.message.updateMany({ where: { invoiceId, status: { in: [...PENDING_STATUSES] } }, data: { status: 'ANNULE', cancelReason: reason } });
}

async function invoiceOfAccount(accountId: string, invoiceId: string | null) {
  if (!invoiceId) return null;
  const org = await prisma.organisation.findUnique({ where: { stripeAccountId: accountId } });
  return org ? prisma.invoice.findFirst({ where: { id: invoiceId, organisationId: org.id } }) : null;
}

/**
 * Prélèvement SEPA validé mais pas encore confirmé : aucune relance tant que la banque n'a pas répondu.
 * État distinct de la pause choisie par le dirigeant. Sans effet si le prélèvement est déjà payé ou refusé
 * (Stripe ne garantit pas l'ordre de ses événements).
 */
export async function holdForSepa(accountId: string, sessionId: string, invoiceId: string | null): Promise<void> {
  const invoice = await invoiceOfAccount(accountId, invoiceId);
  if (!invoice) return;
  await withInvoiceLock(invoice.id, async () => {
    const known =
      (await prisma.sepaHold.findUnique({ where: { sessionId } })) ??
      (await prisma.payment.findUnique({ where: { externalId: sessionId } })) ??
      (await failedDebit(invoice.organisationId, sessionId));
    if (known) return;
    await prisma.$transaction([
      prisma.sepaHold.create({ data: { sessionId, invoiceId: invoice.id } }),
      cancelPendingMessages(invoice.id, BLOCK_LABELS.PRELEVEMENT_EN_COURS),
    ]);
    await recordAudit(invoice.organisationId, ACTOR, 'stripe.prelevement_en_cours', { invoiceId: invoice.id, session: sessionId });
  });
}

const failedDebit = (organisationId: string, sessionId: string) =>
  prisma.auditEvent.findFirst({ where: { organisationId, action: 'stripe.prelevement_echoue', payload: { path: ['session'], equals: sessionId } } });

/** Prélèvement SEPA refusé par la banque : les relances reprennent là où le dirigeant les avait laissées, et il est prévenu. */
export async function releaseSepaHold(
  accountId: string, sessionId: string, invoiceId: string | null, transport?: MailTransport,
): Promise<void> {
  const invoice = await invoiceOfAccount(accountId, invoiceId);
  if (!invoice) return;
  const first = await withInvoiceLock(invoice.id, async () => {
    await prisma.sepaHold.deleteMany({ where: { sessionId } });
    if (await failedDebit(invoice.organisationId, sessionId)) return false;
    await recordAudit(invoice.organisationId, ACTOR, 'stripe.prelevement_echoue', { invoiceId: invoice.id, session: sessionId });
    return true;
  });
  if (!first) return;
  const state = await loadInvoiceState(invoice.id);
  const boss = state && bossEmail(state);
  if (!state || !boss) return;
  try {
    await notifyBossDebitFailed(transport ?? getTransport(), boss, { clientName: state.client.name, invoiceId: invoice.id, invoiceNumber: invoice.number });
  } catch (e) {
    await recordAudit(invoice.organisationId, ACTOR, 'notification.echec', { quoi: 'stripe.prelevement_echoue', erreur: (e as Error).message });
  }
}
