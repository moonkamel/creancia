import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { getRates } from '@/server/repos/rates';
import { upsertInvoice, type InvoiceUpsert } from '@/server/repos/invoices';
import { createOrg, resetDb } from '../helpers/db';

const invoice: InvoiceUpsert = {
  number: 'F-1001',
  clientName: 'Dupont BTP',
  issueDate: '2026-09-01',
  dueDate: '2026-10-01',
  amountTtc: 480_000,
  alreadyPaid: 0,
};

describe('dépôts', () => {
  beforeEach(resetDb);

  it('met à jour une facture réimportée au lieu de la dupliquer', async () => {
    const org = await createOrg();
    const first = await upsertInvoice(org.id, invoice);
    const second = await upsertInvoice(org.id, { ...invoice, amountTtc: 500_000 });
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false, keptPaid: null });
    const all = await prisma.invoice.findMany({ where: { organisationId: org.id } });
    expect(all).toHaveLength(1);
    expect(all[0].amountTtc).toBe(500_000);
  });

  it('regroupe les factures d’un même client', async () => {
    const org = await createOrg();
    await upsertInvoice(org.id, invoice);
    await upsertInvoice(org.id, { ...invoice, number: 'F-1002' });
    expect(await prisma.client.count({ where: { organisationId: org.id } })).toBe(1);
  });

  it('ne cumule pas le montant « déjà payé » à chaque import', async () => {
    const org = await createOrg();
    const { id } = await upsertInvoice(org.id, { ...invoice, alreadyPaid: 300_000 });
    await upsertInvoice(org.id, { ...invoice, alreadyPaid: 300_000 });
    const payments = await prisma.payment.findMany({ where: { invoiceId: id } });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ amount: 300_000, source: 'IMPORT' });
  });

  it('ne double pas un paiement saisi à la main quand le fichier réimporté le contient', async () => {
    const org = await createOrg();
    const { id } = await upsertInvoice(org.id, { ...invoice, amountTtc: 100_000 }, '2026-10-20');
    await prisma.payment.create({ data: { invoiceId: id, date: '2026-10-15', amount: 50_000, source: 'MANUEL' } });
    await upsertInvoice(org.id, { ...invoice, amountTtc: 100_000, alreadyPaid: 50_000 }, '2026-10-20');
    const payments = await prisma.payment.findMany({ where: { invoiceId: id } });
    expect(payments.reduce((s, p) => s + p.amount, 0)).toBe(50_000);
  });

  it("date un paiement importé au plus tard à l'échéance, jamais rétroactivement à l'émission", async () => {
    const org = await createOrg();
    const { id } = await upsertInvoice(org.id, { ...invoice, alreadyPaid: 100_000 }, '2026-12-01');
    const [p] = await prisma.payment.findMany({ where: { invoiceId: id } });
    expect(p.date).toBe('2026-10-01');
    const late = await upsertInvoice(org.id, { ...invoice, number: 'F-2', issueDate: '2026-11-01', dueDate: '2026-12-31', alreadyPaid: 100_000 }, '2026-12-01');
    const [q] = await prisma.payment.findMany({ where: { invoiceId: late.id } });
    expect(q.date).toBe('2026-12-01');
  });

  it('renvoie les taux de référence triés', async () => {
    await prisma.referenceRate.createMany({
      data: [
        { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 },
        { start: '2026-01-01', bceRefiPct: 2.15, legalRateProPct: 3 },
      ],
    });
    expect((await getRates()).map((r) => r.start)).toEqual(['2026-01-01', '2026-07-01']);
  });
});

describe('réimport et paiements déjà enregistrés', () => {
  beforeEach(resetDb);

  const paidOf = async (id: string) => (await prisma.payment.aggregate({ where: { invoiceId: id }, _sum: { amount: true } }))._sum.amount ?? 0;

  it('fichier sans information de paiement : les paiements importés sont conservés', async () => {
    const org = await createOrg();
    const { id } = await upsertInvoice(org.id, { ...invoice, alreadyPaid: 300_000 });
    const again = await upsertInvoice(org.id, { ...invoice, alreadyPaid: undefined });
    expect(await paidOf(id)).toBe(300_000);
    expect(again.keptPaid).toBeNull();
  });

  it('fichier annonçant moins que ce qui est enregistré : rien n’est effacé, l’écart est signalé', async () => {
    const org = await createOrg();
    const { id } = await upsertInvoice(org.id, { ...invoice, alreadyPaid: 300_000 });
    const again = await upsertInvoice(org.id, { ...invoice, alreadyPaid: 0 });
    expect(await paidOf(id)).toBe(300_000);
    expect(again.keptPaid).toEqual({ recorded: 300_000, file: 0 });
  });

  it('baisse confirmée par le dirigeant : le montant du fichier est appliqué', async () => {
    const org = await createOrg();
    const { id } = await upsertInvoice(org.id, { ...invoice, alreadyPaid: 300_000 });
    const again = await upsertInvoice(org.id, { ...invoice, alreadyPaid: 100_000 }, '2026-11-15', true);
    expect(await paidOf(id)).toBe(100_000);
    expect(again.keptPaid).toBeNull();
  });
});
