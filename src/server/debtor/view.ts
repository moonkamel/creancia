import type { LateCharges } from '@/domain/penalties';
import { MissingRateError } from '@/domain/penalties';
import type { Cents, ISODate } from '@/domain/types';
import { prisma } from '@/server/db';
import { getRates } from '@/server/repos/rates';
import { chargesFor, loadInvoiceState, outstandingOf, totalPaid, type InvoiceState } from '@/server/reminders/state';

export type DebtorState = 'A_PAYER' | 'SOLDEE' | 'CONTESTEE' | 'ECHEANCIER' | 'ECHEANCIER_DEMANDE';

export interface DebtorInstallment {
  id: string;
  rank: number;
  dueDate: ISODate;
  amount: Cents;
  /** Reste à payer sur cette mensualité (0 si payée). */
  remaining: Cents;
}

export interface DebtorView {
  invoiceId: string;
  orgName: string;
  clientName: string;
  clientEmail: string | null;
  invoiceNumber: string;
  issueDate: ISODate;
  dueDate: ISODate;
  outstanding: Cents;
  charges: LateCharges | null;
  totalDue: Cents;
  iban: string | null;
  bic: string | null;
  reference: string;
  hasInvoicePdf: boolean;
  state: DebtorState;
  plan: { id: string; status: 'ACCEPTE' | 'EN_ATTENTE'; installments: DebtorInstallment[] } | null;
  dispute: { reason: string; createdAt: Date } | null;
  onlinePayment: boolean;
  /** Prélèvement validé, en attente de la banque : pas de second paiement en ligne. */
  pendingDebit: boolean;
}

/** Répartit les paiements reçus depuis l'acceptation sur les mensualités, dans l'ordre. */
export function allocate(installments: { id: string; rank: number; dueDate: string; amount: number }[], paidSinceStart: Cents): DebtorInstallment[] {
  let left = Math.max(0, paidSinceStart);
  return [...installments]
    .sort((a, b) => a.rank - b.rank)
    .map((i) => {
      const covered = Math.min(i.amount, left);
      left -= covered;
      return { id: i.id, rank: i.rank, dueDate: i.dueDate, amount: i.amount, remaining: i.amount - covered };
    });
}

/** Pénalités affichées au débiteur : seulement celles déjà réclamées par une relance ferme ou une mise en demeure. */
export async function claimedCharges(s: InvoiceState, today: ISODate): Promise<LateCharges | null> {
  const claimed = s.messages.some((m) => m.status === 'ENVOYE' && (m.kind === 'RELANCE_FERME' || m.kind === 'MISE_EN_DEMEURE'));
  if (!claimed) return null;
  try {
    const c = chargesFor(s, 'RELANCE_FERME', today, await getRates());
    return c && (c.penalties > 0 || c.indemnity > 0) ? c : null;
  } catch (e) {
    if (e instanceof MissingRateError) return null;
    throw e;
  }
}

/** Ce que voit le débiteur. Lecture seule : n'écrit rien en base. */
export async function getDebtorView(invoiceId: string, today: ISODate): Promise<DebtorView | null> {
  const s = await loadInvoiceState(invoiceId);
  if (!s) return null;
  const [plan, dispute, pdf] = await Promise.all([
    prisma.paymentPlan.findFirst({
      where: { invoiceId, status: { in: ['ACCEPTE', 'EN_ATTENTE'] } },
      orderBy: { proposedAt: 'desc' },
      include: { installments: true },
    }),
    prisma.dispute.findFirst({ where: { invoiceId, status: 'OUVERT' }, orderBy: { createdAt: 'desc' } }),
    prisma.proofPiece.count({ where: { invoiceId, type: 'FACTURE' } }),
  ]);
  const outstanding = outstandingOf(s);
  const charges = outstanding > 0 ? await claimedCharges(s, today) : null;
  const state: DebtorState =
    outstanding <= 0 ? 'SOLDEE'
    : s.contested ? 'CONTESTEE'
    : plan?.status === 'EN_ATTENTE' ? 'ECHEANCIER_DEMANDE'
    : plan?.status === 'ACCEPTE' ? 'ECHEANCIER'
    : 'A_PAYER';
  const org = s.organisation;
  return {
    invoiceId: s.id,
    orgName: org.name,
    clientName: s.client.name,
    clientEmail: s.client.email,
    invoiceNumber: s.number,
    issueDate: s.issueDate,
    dueDate: s.dueDate,
    outstanding,
    charges,
    totalDue: charges ? charges.totalDue : outstanding,
    iban: org.iban,
    bic: org.bic,
    reference: s.number,
    hasInvoicePdf: pdf > 0,
    state,
    plan: plan
      ? {
          id: plan.id,
          status: plan.status as 'ACCEPTE' | 'EN_ATTENTE',
          installments: allocate(plan.installments, plan.status === 'ACCEPTE' ? totalPaid(s) - plan.paidAtStart : 0),
        }
      : null,
    dispute: dispute ? { reason: dispute.reason, createdAt: dispute.createdAt } : null,
    onlinePayment: !!process.env.STRIPE_SECRET_KEY && !!org.stripeAccountId && org.stripeChargesEnabled,
    pendingDebit: s.sepaHolds.length > 0,
  };
}
