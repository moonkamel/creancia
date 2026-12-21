import { averageDelayToTitle, recoveryRate } from '@/domain/metrics';
import { daysBetween, addDays } from '@/domain/dates';
import { computeLateCharges, MissingRateError, type LateCharges } from '@/domain/penalties';
import { assessProof, type ProofAssessment } from '@/domain/proof';
import { recommendProcedure, type Routing } from '@/domain/routing';
import type { Cents, ISODate, RatePeriod } from '@/domain/types';
import { prisma } from '@/server/db';
import { getRates } from '@/server/repos/rates';
import type { Prisma } from '@/generated/prisma/client';

export type InvoiceStage = 'A_VENIR' | 'EN_RETARD' | 'LITIGE' | 'PRETE' | 'EN_PROCEDURE' | 'SOLDEE';

export const STAGE_LABELS: Record<InvoiceStage, string> = {
  A_VENIR: 'À venir',
  EN_RETARD: 'En retard',
  LITIGE: 'En litige',
  PRETE: 'Prête pour la procédure',
  EN_PROCEDURE: 'Chez le commissaire de justice',
  SOLDEE: 'Soldée',
};

export interface InvoiceView {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  clientCommercant: 'OUI' | 'NON' | 'A_CONFIRMER';
  organisationCommercant: 'OUI' | 'NON' | 'A_CONFIRMER';
  issueDate: ISODate;
  dueDate: ISODate;
  amountTtc: Cents;
  outstanding: Cents;
  contested: boolean;
  charges: LateCharges | null;
  chargesError: string | null;
  routing: Routing;
  proof: ProofAssessment;
  stage: InvoiceStage;
}

export interface DashboardView {
  toCollect: Cents;
  overdue: Cents;
  dsoDays: number | null;
  /** Part encaissée des factures échues de 1 à 6 mois. */
  recoveryRatePct: number | null;
  /** Délai moyen entre l'échéance et le titre exécutoire. */
  delayToTitleDays: number | null;
  counts: Record<InvoiceStage, number>;
  invoices: InvoiceView[];
}

const invoiceInclude = {
  client: true,
  payments: true,
  proofPieces: true,
  organisation: true,
  _count: { select: { disputes: true } },
  procedures: { where: { status: { notIn: ['REGLEE', 'ABANDONNEE'] } }, select: { id: true }, take: 1 },
} satisfies Prisma.InvoiceInclude;

type InvoiceRow = NonNullable<Awaited<ReturnType<typeof loadInvoice>>>;

function loadInvoice(orgId: string, invoiceId: string) {
  return prisma.invoice.findFirst({ where: { id: invoiceId, organisationId: orgId }, include: invoiceInclude });
}

function buildView(inv: InvoiceRow, rates: RatePeriod[], asOf: ISODate): InvoiceView {
  const payments = inv.payments.map((p) => ({ date: p.date, amount: p.amount }));
  const paid = payments.filter((p) => p.date <= asOf).reduce((s, p) => s + p.amount, 0);
  const outstanding = Math.max(0, inv.amountTtc - paid);

  let charges: LateCharges | null = null;
  let chargesError: string | null = null;
  try {
    charges = computeLateCharges({
      amountTtc: inv.amountTtc,
      dueDate: inv.dueDate,
      asOf,
      payments,
      debtorCommercant: inv.client.commercant,
      contractRatePct: inv.organisation.contractRatePct,
      rates,
    });
  } catch (e) {
    if (!(e instanceof MissingRateError)) throw e;
    chargesError = e.message;
  }

  // Un litige signalé par le client, même clos depuis, exclut la créance « reçue sans refus ».
  const proof = assessProof(inv.proofPieces.map((p) => p.type), inv.contested || inv._count.disputes > 0);
  const routing = recommendProcedure({
    dueDate: inv.dueDate,
    asOf,
    outstanding,
    totalDue: charges ? charges.totalDue : null,
    contested: inv.contested,
    creditorCommercant: inv.organisation.commercant,
    debtorCommercant: inv.client.commercant,
    collectiveProcedurePublishedAt: inv.client.collectiveProcedurePublishedAt,
    receivedWithoutRefusal: proof.receivedWithoutRefusal,
  });

  let stage: InvoiceStage;
  if (outstanding === 0) stage = 'SOLDEE';
  else if (inv.procedures.length > 0) stage = 'EN_PROCEDURE';
  else if (inv.contested) stage = 'LITIGE';
  else if (routing.procedure === 'L126' || routing.procedure === 'L125_1') stage = 'PRETE';
  else if (asOf > inv.dueDate) stage = 'EN_RETARD';
  else stage = 'A_VENIR';

  return {
    id: inv.id,
    number: inv.number,
    clientId: inv.clientId,
    clientName: inv.client.name,
    clientCommercant: inv.client.commercant,
    organisationCommercant: inv.organisation.commercant,
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    amountTtc: inv.amountTtc,
    outstanding,
    contested: inv.contested,
    charges,
    chargesError,
    routing,
    proof,
    stage,
  };
}

/** Vue de la facture, ou `null` si elle n'appartient pas à l'entreprise ; toute autre erreur remonte. */
export async function findInvoiceView(orgId: string, invoiceId: string, asOf: ISODate): Promise<InvoiceView | null> {
  const inv = await loadInvoice(orgId, invoiceId);
  return inv ? buildView(inv, await getRates(), asOf) : null;
}

export async function getInvoiceView(orgId: string, invoiceId: string, asOf: ISODate): Promise<InvoiceView> {
  const inv = await loadInvoice(orgId, invoiceId);
  if (!inv) throw new Error('Facture introuvable');
  return buildView(inv, await getRates(), asOf);
}

const STAGE_ORDER: Record<InvoiceStage, number> = { PRETE: 0, EN_RETARD: 0, LITIGE: 0, EN_PROCEDURE: 0, A_VENIR: 1, SOLDEE: 2 };

export async function getDashboard(orgId: string, asOf: ISODate): Promise<DashboardView> {
  const [rows, rates] = await Promise.all([
    prisma.invoice.findMany({ where: { organisationId: orgId }, include: invoiceInclude }),
    getRates(),
  ]);
  const invoices = rows.map((r) => buildView(r, rates, asOf));
  // Factures ouvertes en retard d'abord (retard décroissant), puis à venir, puis soldées.
  invoices.sort((a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] || a.dueDate.localeCompare(b.dueDate));

  const counts: Record<InvoiceStage, number> = { A_VENIR: 0, EN_RETARD: 0, LITIGE: 0, PRETE: 0, EN_PROCEDURE: 0, SOLDEE: 0 };
  for (const v of invoices) counts[v.stage]++;

  const toCollect = invoices.reduce((s, v) => s + v.outstanding, 0);
  const overdue = invoices.filter((v) => v.dueDate < asOf).reduce((s, v) => s + v.outstanding, 0);

  // Délai moyen de paiement, pondéré par le montant, sur les factures soldées depuis 90 jours.
  const since = addDays(asOf, -90);
  let weighted = 0;
  let weight = 0;
  for (const r of rows) {
    const view = invoices.find((v) => v.id === r.id);
    if (view?.stage !== 'SOLDEE' || r.payments.length === 0) continue;
    const lastPayment = r.payments.map((p) => p.date).sort().at(-1) as ISODate;
    if (lastPayment < since || lastPayment > asOf) continue;
    weighted += daysBetween(r.issueDate, lastPayment) * r.amountTtc;
    weight += r.amountTtc;
  }
  const dsoDays = weight === 0 ? null : Math.round(weighted / weight);

  const recoveryRatePct = recoveryRate(
    rows.map((r) => ({ amountTtc: r.amountTtc, dueDate: r.dueDate, payments: r.payments })),
    asOf,
  );
  const titles = await prisma.procedureEvent.findMany({
    where: { status: 'TITRE_OBTENU', procedure: { organisationId: orgId } },
    select: { date: true, procedure: { select: { invoice: { select: { dueDate: true } } } } },
  });
  const delayToTitleDays = averageDelayToTitle(titles.map((t) => ({ dueDate: t.procedure.invoice.dueDate, titleOn: t.date })));

  return { toCollect, overdue, dsoDays, recoveryRatePct, delayToTitleDays, counts, invoices };
}
