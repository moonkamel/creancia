import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { upsertInvoice } from '@/server/repos/invoices';
import { findInvoiceView, getDashboard, getInvoiceView } from '@/server/invoice-view';
import { createOrg, resetDb } from '../helpers/db';

const AS_OF = '2026-11-15';

async function setup() {
  await prisma.referenceRate.createMany({
    data: [
      { start: '2026-01-01', bceRefiPct: 2.15, legalRateProPct: 3 },
      { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 },
    ],
  });
  const org = await createOrg({ commercant: 'OUI' });
  const soldee = await upsertInvoice(org.id, {
    number: 'A', clientName: 'Client Soldé', issueDate: '2026-08-01', dueDate: '2026-09-01', amountTtc: 100_000, alreadyPaid: 0,
  });
  await prisma.payment.create({ data: { invoiceId: soldee.id, date: '2026-09-20', amount: 100_000, source: 'MANUEL' } });
  const partielle = await upsertInvoice(org.id, {
    number: 'B', clientName: 'Dupont BTP', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 480_000, alreadyPaid: 100_000,
  });
  const prete = await upsertInvoice(org.id, {
    number: 'C', clientName: 'Studio Néon', issueDate: '2026-09-15', dueDate: '2026-10-15', amountTtc: 1_230_000, alreadyPaid: 0,
  });
  await prisma.client.update({ where: { organisationId_name: { organisationId: org.id, name: 'Studio Néon' } }, data: { commercant: 'OUI' } });
  await prisma.proofPiece.create({ data: { invoiceId: prete.id, type: 'PREUVE_RECEPTION', filePath: 'x', originalName: 'x.pdf', source: 'MANUEL' } });
  const aVenir = await upsertInvoice(org.id, {
    number: 'D', clientName: 'Assoc. Lumen', issueDate: '2026-11-01', dueDate: '2026-12-31', amountTtc: 190_050, alreadyPaid: 0,
  });
  return { org, soldee, partielle, prete, aVenir };
}

describe('vue facture', () => {
  beforeEach(resetDb);

  it('une facture soldée ne demande plus rien', async () => {
    const { org, soldee } = await setup();
    const v = await getInvoiceView(org.id, soldee.id, AS_OF);
    expect(v.stage).toBe('SOLDEE');
    expect(v.routing.procedure).toBe('AUCUNE');
  });

  it('calcule le solde après un paiement partiel', async () => {
    const { org, partielle } = await setup();
    const v = await getInvoiceView(org.id, partielle.id, AS_OF);
    expect(v.charges?.outstanding).toBe(380_000);
    expect(v.stage).toBe('EN_RETARD');
    expect(v.routing.procedure).toBe('STATUT_A_CONFIRMER');
  });

  it('marque comme prête une facture B2B reçue et non contestée', async () => {
    const { org, prete } = await setup();
    const v = await getInvoiceView(org.id, prete.id, AS_OF);
    expect(v.routing.procedure).toBe('L126');
    expect(v.stage).toBe('PRETE');
    expect(v.proof.receivedWithoutRefusal).toBe(true);
  });

  it("un litige signalé par le client, même résolu, exclut « reçue sans refus » (L126)", async () => {
    const { org, prete } = await setup();
    await prisma.dispute.create({ data: { organisationId: org.id, invoiceId: prete.id, reason: 'NON_CONFORME', status: 'RESOLU' } });
    const v = await getInvoiceView(org.id, prete.id, AS_OF);
    expect(v.proof.receivedWithoutRefusal).toBe(false);
    expect(v.routing.procedure).not.toBe('L126');
  });

  it('signale un taux manquant au lieu de calculer à 0 %', async () => {
    const { org, partielle } = await setup();
    const v = await getInvoiceView(org.id, partielle.id, '2027-01-05');
    expect(v.charges).toBeNull();
    expect(v.chargesError).toContain('Taux de référence manquant');
  });

  it("ne classe pas « prête » une petite créance dont le total ne peut pas être calculé", async () => {
    const { org, aVenir } = await setup();
    // Entreprise non commerçante (profession libérale) qui facture un client commerçant : le montant décide de la procédure.
    await prisma.organisation.update({ where: { id: org.id }, data: { commercant: 'NON' } });
    await prisma.client.updateMany({ where: { name: 'Assoc. Lumen' }, data: { commercant: 'OUI' } });
    const v = await getInvoiceView(org.id, aVenir.id, '2027-01-05');
    expect(v.chargesError).not.toBeNull();
    expect(v.routing.procedure).toBe('MONTANT_A_RECALCULER');
    expect(v.stage).toBe('EN_RETARD');
  });

  it("refuse l'accès à la facture d'une autre entreprise", async () => {
    const { prete } = await setup();
    const other = await createOrg({ siren: '552100554', name: 'Autre' });
    await expect(getInvoiceView(other.id, prete.id, AS_OF)).rejects.toThrow();
  });
});

describe('tableau de bord', () => {
  beforeEach(resetDb);

  it('totalise les montants et compte les étapes', async () => {
    await setup();
    const org = await prisma.organisation.findFirstOrThrow();
    const d = await getDashboard(org.id, AS_OF);
    expect(d.counts).toEqual({ A_VENIR: 1, EN_RETARD: 1, LITIGE: 0, PRETE: 1, EN_PROCEDURE: 0, SOLDEE: 1 });
    expect(d.toCollect).toBe(380_000 + 1_230_000 + 190_050);
    expect(d.overdue).toBe(380_000 + 1_230_000);
    expect(d.dsoDays).toBe(50);
    expect(d.invoices.map((i) => i.number)).toEqual(['B', 'C', 'D', 'A']);
  });
});

describe('facture chez le commissaire de justice', () => {
  beforeEach(resetDb);

  async function withProcedure(status: 'ENVOYEE' | 'ABANDONNEE') {
    const s = await setup();
    await prisma.bailiff.deleteMany();
    const bailiff = await prisma.bailiff.create({ data: { name: 'Maître Alpha', office: 'Étude Alpha', email: 'alpha@exemple.test' } });
    await prisma.procedure.create({
      data: {
        organisationId: s.org.id, invoiceId: s.prete.id, type: 'L126', bailiffId: bailiff.id, status,
        archivePath: '', summaryPath: '', sentAt: new Date('2026-11-10T09:00:00Z'), sentBy: 'marie@atelier.fr',
      },
    });
    return s;
  }

  it('compte dans « Chez le commissaire de justice », plus dans « Prête »', async () => {
    const { org, prete } = await withProcedure('ENVOYEE');
    expect((await getInvoiceView(org.id, prete.id, AS_OF)).stage).toBe('EN_PROCEDURE');
    const d = await getDashboard(org.id, AS_OF);
    expect(d.counts.EN_PROCEDURE).toBe(1);
    expect(d.counts.PRETE).toBe(0);
  });

  it('procédure abandonnée : de nouveau « Prête »', async () => {
    const { org, prete } = await withProcedure('ABANDONNEE');
    expect((await getInvoiceView(org.id, prete.id, AS_OF)).stage).toBe('PRETE');
    expect((await getDashboard(org.id, AS_OF)).counts.EN_PROCEDURE).toBe(0);
  });
});

describe('findInvoiceView', () => {
  beforeEach(async () => {
    await resetDb();
  });
  it("facture introuvable : null (et non une exception)", async () => {
    const org = await createOrg({ siren: '732829320' });
    expect(await findInvoiceView(org.id, 'inexistante', '2026-11-15')).toBeNull();
  });
});
