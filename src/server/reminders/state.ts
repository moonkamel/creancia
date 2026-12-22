import { BOSS_MEMBERS } from '@/server/boss';
import { computeLateCharges, type LateCharges } from '@/domain/penalties';
import { reminderBlock, type BlockReason } from '@/domain/reminder-rules';
import type { StepKind } from '@/domain/scenario';
import type { ISODate, RatePeriod } from '@/domain/types';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/server/db';

const include = {
  client: true,
  payments: true,
  messages: true,
  paymentPlans: { where: { status: { in: ['ACCEPTE', 'EN_ATTENTE'] } }, orderBy: { proposedAt: 'desc' }, take: 1 },
  procedures: { where: { status: { notIn: ['REGLEE', 'ABANDONNEE'] } }, take: 1 },
  sepaHolds: true,
  bankTransactions: { where: { status: 'A_CONFIRMER' }, select: { id: true } },
  organisation: { include: { scenario: { include: { steps: true } }, members: BOSS_MEMBERS } },
} satisfies Prisma.InvoiceInclude;

export function loadInvoiceState(invoiceId: string) {
  return prisma.invoice.findUnique({ where: { id: invoiceId }, include });
}

/** Factures encore dues de l'entreprise (les soldées ne sont pas relues à chaque passage). */
export async function loadOrgInvoiceStates(orgId: string) {
  const open = await prisma.$queryRaw<{ id: string }[]>`
    SELECT i.id FROM "Invoice" i
    LEFT JOIN "Payment" p ON p."invoiceId" = i.id
    WHERE i."organisationId" = ${orgId}
    GROUP BY i.id, i."amountTtc"
    HAVING COALESCE(SUM(p.amount), 0) < i."amountTtc"`;
  if (!open.length) return [];
  return prisma.invoice.findMany({ where: { id: { in: open.map((r) => r.id) } }, include });
}

export type InvoiceState = NonNullable<Awaited<ReturnType<typeof loadInvoiceState>>>;

export const totalPaid = (s: InvoiceState) => s.payments.reduce((sum, p) => sum + p.amount, 0);
export const outstandingOf = (s: InvoiceState) => Math.max(0, s.amountTtc - totalPaid(s));

/** Relu juste avant chaque décision : tout paiement enregistré, quelle que soit sa date, arrête les relances. */
export function blockFor(s: InvoiceState): BlockReason | null {
  return reminderBlock({
    outstanding: outstandingOf(s),
    totalPaid: totalPaid(s),
    resumedPaid: s.remindersResumedPaid,
    contested: s.contested,
    paused: s.remindersPaused,
    collectiveProcedure: !!s.client.collectiveProcedurePublishedAt,
    clientEmail: s.client.email,
    scenarioActive: !!s.organisation.scenario?.activatedAt,
    plan: s.paymentPlans[0] ? (s.paymentPlans[0].status as 'ACCEPTE' | 'EN_ATTENTE') : null,
    openProcedure: s.procedures.length > 0,
    pendingDebit: s.sepaHolds.length > 0,
    pendingTransfer: s.bankTransactions.length > 0,
  });
}

export const PENALTY_STEPS: StepKind[] = ['RELANCE_FERME', 'MISE_EN_DEMEURE'];

/**
 * Sommes réclamées aux étapes à pénalités. Indemnité et pénalités légales seulement pour un client
 * commerçant confirmé ; sinon, pénalités contractuelles seules. Lève MissingRateError si un taux manque.
 */
export function chargesFor(s: InvoiceState, kind: StepKind, today: ISODate, rates: RatePeriod[]): LateCharges | null {
  if (!PENALTY_STEPS.includes(kind)) return null;
  return computeLateCharges({
    amountTtc: s.amountTtc,
    dueDate: s.dueDate,
    asOf: today,
    payments: s.payments.map((p) => ({ date: p.date, amount: p.amount })),
    debtorCommercant: s.client.commercant === 'OUI' ? 'OUI' : 'NON',
    contractRatePct: s.organisation.contractRatePct,
    rates,
  });
}

/** Adresse du dirigeant. */
export const bossEmail = (s: InvoiceState) => s.organisation.members[0]?.user.email ?? null;
