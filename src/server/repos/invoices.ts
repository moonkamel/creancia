import { todayParis } from '@/domain/dates';
import type { Cents, ISODate, PaymentEvent } from '@/domain/types';
import { manualPaymentError } from '@/domain/payment-rules';
import { MissingRateError } from '@/domain/penalties';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/server/db';
import { withInvoiceLock } from '@/server/lock';
import { chargesFor, loadInvoiceState } from '@/server/reminders/state';
import { getRates } from '@/server/repos/rates';

export interface InvoiceUpsert {
  number: string;
  clientName: string;
  clientSiren?: string;
  clientEmail?: string;
  issueDate: ISODate;
  dueDate: ISODate;
  amountTtc: Cents;
  /** Total réglé selon le fichier ; absent si le fichier n'en dit rien. */
  alreadyPaid?: Cents;
}

export interface UpsertResult {
  id: string;
  created: boolean;
  /** Le fichier annonce moins que les paiements enregistrés : rien n'a été effacé, au dirigeant de confirmer. */
  keptPaid: { recorded: Cents; file: Cents } | null;
}

/**
 * `alreadyPaid` est le total réglé selon le fichier importé. Seul l'écart avec les paiements
 * saisis à la main devient un paiement « IMPORT », daté au plus tard de l'échéance : sans date
 * réelle de règlement, on ne réclame jamais de pénalités sur une somme peut-être payée à temps.
 * Un paiement déjà importé n'est réduit que si `lowerPaid` le demande.
 */
export async function upsertInvoice(
  orgId: string,
  data: InvoiceUpsert,
  importDate: ISODate = todayParis(),
  lowerPaid = false,
): Promise<UpsertResult> {
  return prisma.$transaction((tx) => upsertInvoiceTx(tx, orgId, data, importDate, lowerPaid));
}

/** Même chose, dans une transaction ouverte par l'appelant (import d'un fichier entier). */
export async function upsertInvoiceTx(
  tx: Prisma.TransactionClient,
  orgId: string,
  data: InvoiceUpsert,
  importDate: ISODate = todayParis(),
  lowerPaid = false,
): Promise<UpsertResult> {
  const client = await tx.client.upsert({
    where: { organisationId_name: { organisationId: orgId, name: data.clientName } },
    create: { organisationId: orgId, name: data.clientName, siren: data.clientSiren, email: data.clientEmail },
    update: {
      ...(data.clientSiren ? { siren: data.clientSiren } : {}),
      ...(data.clientEmail ? { email: data.clientEmail } : {}),
    },
  });
  const existing = await tx.invoice.findUnique({
    where: { organisationId_number: { organisationId: orgId, number: data.number } },
  });
  const fields = {
    clientId: client.id,
    issueDate: data.issueDate,
    dueDate: data.dueDate,
    amountTtc: data.amountTtc,
  };
  const invoice = existing
    ? await tx.invoice.update({ where: { id: existing.id }, data: fields })
    : await tx.invoice.create({ data: { organisationId: orgId, number: data.number, ...fields } });

  const result = { id: invoice.id, created: !existing, keptPaid: null };
  if (data.alreadyPaid === undefined) return result;
  const payments = await tx.payment.findMany({ where: { invoiceId: invoice.id }, select: { amount: true, source: true } });
  const recorded = payments.reduce((n, p) => n + p.amount, 0);
  if (!lowerPaid && data.alreadyPaid < recorded && payments.some((p) => p.source === 'IMPORT')) {
    return { ...result, keptPaid: { recorded, file: data.alreadyPaid } };
  }

  await tx.payment.deleteMany({ where: { invoiceId: invoice.id, source: 'IMPORT' } });
  const manual = await tx.payment.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } });
  const gap = data.alreadyPaid - (manual._sum.amount ?? 0);
  if (gap > 0) {
    const date = data.dueDate < importDate ? data.dueDate : importDate;
    await tx.payment.create({ data: { invoiceId: invoice.id, date, amount: gap, source: 'IMPORT' } });
  }
  return result;
}

export async function addPayment(invoiceId: string, p: PaymentEvent, source: 'MANUEL' | 'IMPORT'): Promise<void> {
  await prisma.payment.create({ data: { invoiceId, date: p.date, amount: p.amount, source } });
}

/** Pénalités et indemnité que le client peut régler en plus du principal ; 0 si elles ne sont pas calculables. */
async function chargesDue(invoiceId: string, today: ISODate): Promise<Cents> {
  const s = await loadInvoiceState(invoiceId);
  if (!s) return 0;
  try {
    const c = chargesFor(s, 'RELANCE_FERME', today, await getRates());
    return c ? c.totalDue - c.outstanding : 0;
  } catch (e) {
    if (e instanceof MissingRateError) return 0;
    throw e;
  }
}

/** Paiement saisi sur la fiche : contrôlé puis enregistré sous le verrou de la facture. Renvoie l'erreur à afficher, ou null. */
export async function recordManualPayment(invoiceId: string, p: PaymentEvent, today: ISODate = todayParis()): Promise<string | null> {
  return withInvoiceLock(invoiceId, async () => {
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { payments: true } });
    const remaining = invoice.amountTtc - invoice.payments.reduce((n, x) => n + x.amount, 0);
    const charges = await chargesDue(invoiceId, today);
    const error = manualPaymentError({ date: p.date, amount: p.amount, issueDate: invoice.issueDate, remaining, charges, today });
    if (error) return error;
    await addPayment(invoiceId, p, 'MANUEL');
    return null;
  });
}
