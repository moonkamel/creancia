import type { Cents, ISODate, PaymentEvent } from '@/domain/types';
import { prisma } from '@/server/db';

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

export async function upsertInvoice(orgId: string, data: InvoiceUpsert): Promise<{ id: string; created: boolean }> {
  return prisma.$transaction(async (tx) => {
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
    if (data.alreadyPaid > 0) {
      await tx.payment.create({
        data: { invoiceId: invoice.id, date: data.issueDate, amount: data.alreadyPaid, source: 'IMPORT' },
      });
    }
    return { id: invoice.id, created: !existing };
  });
}

export async function addPayment(invoiceId: string, p: PaymentEvent, source: 'MANUEL' | 'IMPORT'): Promise<void> {
  await prisma.payment.create({ data: { invoiceId, date: p.date, amount: p.amount, source } });
}
