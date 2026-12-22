import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { getReminderDashboard } from '@/server/reminders/status';
import { createOrg, resetDb } from '../helpers/db';

async function orgWithItems(siren: string, number: string) {
  const org = await createOrg({ siren });
  const client = await prisma.client.create({ data: { organisationId: org.id, name: `Client ${number}`, commercant: 'OUI', email: 'c@x.fr' } });
  const inv = (n: string) =>
    prisma.invoice.create({ data: { organisationId: org.id, clientId: client.id, number: n, issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 90000 } });
  const a = await inv(`${number}-A`);
  const b = await inv(`${number}-B`);
  const plan = await prisma.paymentPlan.create({ data: { organisationId: org.id, invoiceId: a.id, status: 'EN_ATTENTE', total: 90000, paidAtStart: 0 } });
  await prisma.paymentPlan.create({ data: { organisationId: org.id, invoiceId: b.id, status: 'REFUSE', total: 90000, paidAtStart: 0 } });
  const dispute = await prisma.dispute.create({ data: { organisationId: org.id, invoiceId: b.id, reason: 'DEJA_PAYE', comment: 'Payé le 3/10' } });
  await prisma.dispute.create({ data: { organisationId: org.id, invoiceId: a.id, reason: 'AUTRE', comment: 'x', status: 'RESOLU' } });
  return { org, plan, dispute, a, b };
}

beforeEach(async () => {
  await resetDb();
});

describe('getReminderDashboard', () => {
  it("échéanciers à examiner et litiges ouverts de l'entreprise seulement", async () => {
    const mine = await orgWithItems('732829320', 'F');
    await orgWithItems('552100554', 'G');
    const r = await getReminderDashboard(mine.org.id, '2026-11-15');
    expect(r.plansToReview).toEqual([{ planId: mine.plan.id, invoiceId: mine.a.id, clientName: 'Client F', number: 'F-A' }]);
    expect(r.openDisputes).toEqual([{ disputeId: mine.dispute.id, invoiceId: mine.b.id, clientName: 'Client F', number: 'F-B', reason: 'Déjà payé' }]);
  });
});

describe('prescriptionSoon', () => {
  it('signale les factures qui seront prescrites dans les 90 jours, hors procédure ouverte et factures soldées', async () => {
    const org = await createOrg({ siren: '732829320' });
    const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Vieux client', commercant: 'OUI', email: 'c@x.fr' } });
    const inv = (number: string, dueDate: string) =>
      prisma.invoice.create({ data: { organisationId: org.id, clientId: client.id, number, issueDate: '2022-01-01', dueDate, amountTtc: 90000 } });
    const soon = await inv('P-1', '2022-02-01');
    await inv('P-2', '2022-06-01');
    const paid = await inv('P-3', '2022-02-01');
    await prisma.payment.create({ data: { invoiceId: paid.id, date: '2022-03-01', amount: 90000, source: 'MANUEL' } });
    const inProcedure = await inv('P-4', '2022-02-01');
    const bailiff = await prisma.bailiff.upsert({ where: { email: 'prescription@exemple.test' }, update: {}, create: { name: 'Maître Prescription', office: 'Étude Vitest', email: 'prescription@exemple.test' } });
    await prisma.procedure.create({
      data: { organisationId: org.id, invoiceId: inProcedure.id, type: 'L126', bailiffId: bailiff.id, status: 'ENVOYEE', archivePath: 'a', summaryPath: 's', sentAt: new Date(), sentBy: 'x' },
    });
    const r = await getReminderDashboard(org.id, '2026-12-21');
    expect(r.prescriptionSoon).toEqual([{ invoiceId: soon.id, clientName: 'Vieux client', number: 'P-1', prescriptionDate: '2027-02-01' }]);
  });
});

describe('relances arrêtées par un paiement partiel', () => {
  it('signale la facture en retard à moitié payée, pas celle soldée ni celle sous échéancier', async () => {
    const org = await createOrg({ siren: '732829320' });
    const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Martin SARL', commercant: 'OUI', email: 'c@x.fr' } });
    const inv = (number: string) =>
      prisma.invoice.create({ data: { organisationId: org.id, clientId: client.id, number, issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 90000 } });
    const partial = await inv('P-1');
    const paid = await inv('P-2');
    const planned = await inv('P-3');
    await prisma.payment.createMany({
      data: [
        { invoiceId: partial.id, date: '2026-10-10', amount: 30000, source: 'MANUEL' },
        { invoiceId: paid.id, date: '2026-10-10', amount: 90000, source: 'MANUEL' },
        { invoiceId: planned.id, date: '2026-10-10', amount: 30000, source: 'MANUEL' },
      ],
    });
    await prisma.paymentPlan.create({ data: { organisationId: org.id, invoiceId: planned.id, status: 'ACCEPTE', total: 60000, paidAtStart: 30000 } });
    const r = await getReminderDashboard(org.id, '2026-11-15');
    expect(r.stoppedByPartialPayment).toEqual([{ invoiceId: partial.id, clientName: 'Martin SARL', number: 'P-1', outstanding: 60000 }]);
  });
});
