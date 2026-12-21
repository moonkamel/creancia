import { todayParis } from '@/domain/dates';
import type { Cents, ISODate, PaymentEvent } from '@/domain/types';
import { manualPaymentError } from '@/domain/payment-rules';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/server/db';
import { withInvoiceLock } from '@/server/lock';

export interface InvoiceUpsert {
  number: string;
  clientName: string;
  clientSiren?: string;
  clientEmail?: string;
  issueDate: ISODate;
  dueDate: ISODate;
  amountTtc: Cents;
  alreadyPaid: Cents;
}

/**
 * `alreadyPaid` est le total réglé selon le fichier importé. Seul l'écart avec les paiements
 * saisis à la main devient un paiement « IMPORT », daté au plus tard de l'échéance : sans date
 * réelle de règlement, on ne réclame jamais de pénalités sur une somme peut-être payée à temps.
 */
export async function upsertInvoice(
  orgId: string,
  data: InvoiceUpsert,
  importDate: ISODate = todayParis(),
): Promise<{ id: string; created: boolean }> {
  return prisma.$transaction((tx) => upsertInvoiceTx(tx, orgId, data, importDate));
}

/** Même chose, dans une transaction ouverte par l'appelant (import d'un fichier entier). */
export async function upsertInvoiceTx(
  tx: Prisma.TransactionClient,
  orgId: string,
  data: InvoiceUpsert,
  importDate: ISODate = todayParis(),
): Promise<{ id: string; created: boolean }> {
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

  await tx.payment.deleteMany({ where: { invoiceId: invoice.id, source: 'IMPORT' } });
  const manual = await tx.payment.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } });
  const gap = data.alreadyPaid - (manual._sum.amount ?? 0);
  if (gap > 0) {
    const date = data.dueDate < importDate ? data.dueDate : importDate;
    await tx.payment.create({ data: { invoiceId: invoice.id, date, amount: gap, source: 'IMPORT' } });
  }
  return { id: invoice.id, created: !existing };
}

export async function addPayment(invoiceId: string, p: PaymentEvent, source: 'MANUEL' | 'IMPORT'): Promise<void> {
  await prisma.payment.create({ data: { invoiceId, date: p.date, amount: p.amount, source } });
}

/** Paiement saisi sur la fiche : contrôlé puis enregistré sous le verrou de la facture. Renvoie l'erreur à afficher, ou null. */
export async function recordManualPayment(invoiceId: string, p: PaymentEvent, today: ISODate = todayParis()): Promise<string | null> {
  return withInvoiceLock(invoiceId, async () => {
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { payments: true } });
    const remaining = invoice.amountTtc - invoice.payments.reduce((n, x) => n + x.amount, 0);
    const error = manualPaymentError({ date: p.date, amount: p.amount, issueDate: invoice.issueDate, remaining, today });
    if (error) return error;
    await addPayment(invoiceId, p, 'MANUEL');
    return null;
  });
}
