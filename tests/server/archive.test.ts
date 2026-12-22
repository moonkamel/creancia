import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { buildDossier, planEntries } from '@/server/procedure/archive';
import { pdfSafe, summaryLines } from '@/server/procedure/summary-pdf';
import { createOrg, resetDb } from '../helpers/db';

const TODAY = '2026-11-20';
const dir = () => path.join(process.env.UPLOAD_DIR ?? './uploads/test', 'archive-test');
function file(name: string, content: string) {
  mkdirSync(dir(), { recursive: true });
  const p = path.join(dir(), name);
  writeFileSync(p, content);
  return p;
}

async function setup() {
  await prisma.referenceRate.createMany({
    data: [
      { start: '2026-01-01', bceRefiPct: 2.15, legalRateProPct: 3 },
      { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 },
    ],
  });
  const org = await createOrg({ commercant: 'OUI' });
  await prisma.organisation.update({ where: { id: org.id }, data: { address: '3 rue Verte, 69001 Lyon' } });
  await prisma.user.create({ data: { email: 'marie@atelier.fr', organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  const client = await prisma.client.create({
    data: { organisationId: org.id, name: 'Studio Néon', siren: '552100554', email: 'compta@neon.fr', commercant: 'OUI' },
  });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1011', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 1230000 },
  });
  const scenario = await prisma.scenario.create({
    data: { organisationId: org.id, steps: { create: { kind: 'RELANCE', offsetDays: 8, subjectTemplate: 's', bodyTemplate: 'b' } } },
    include: { steps: true },
  });
  await prisma.message.create({
    data: {
      organisationId: org.id, invoiceId: invoice.id, stepId: scenario.steps[0].id, kind: 'RELANCE', status: 'ENVOYE',
      subject: 'Facture F-1011 : votre règlement est attendu', body: 'b', aiUsed: false, requiresApproval: false,
      plannedFor: '2026-10-09', sentAt: new Date('2026-10-09T08:00:00Z'), deliveredAt: new Date('2026-10-09T08:01:00Z'),
    },
  });
  const dispute = await prisma.dispute.create({
    data: { organisationId: org.id, invoiceId: invoice.id, reason: 'DEJA_PAYE', status: 'RESOLU', resolvedAt: new Date('2026-10-20T10:00:00Z') },
  });
  await prisma.payment.create({ data: { invoiceId: invoice.id, date: '2026-10-15', amount: 30000, source: 'MANUEL' } });
  const mk = (type: 'FACTURE' | 'CGV' | 'RELANCE' | 'AUTRE', name: string, at: string, disputeId?: string) =>
    prisma.proofPiece.create({
      data: {
        invoiceId: invoice.id, type, filePath: file(name, `contenu ${name}`), originalName: name, source: 'UTILISATEUR',
        createdAt: new Date(at), disputeId,
      },
    });
  // Dans le désordre : l'archive trie par type puis par date.
  await mk('RELANCE', 'relance-F-1011.txt', '2026-10-09T08:00:00Z');
  await mk('CGV', 'CGV atelier.pdf', '2026-09-01T00:00:00Z');
  await mk('FACTURE', 'F-1011.pdf', '2026-09-02T00:00:00Z');
  await mk('AUTRE', 'preuve-paiement-client.pdf', '2026-10-18T00:00:00Z', dispute.id);
  return { org, client, invoice };
}

describe('archive du dossier', () => {
  beforeEach(async () => {
    await resetDb();
    rmSync(dir(), { recursive: true, force: true });
  });

  it('contient la fiche, le décompte et les pièces numérotées, sans les pièces du débiteur', async () => {
    const { org, invoice } = await setup();
    const { zip, summaryPdf, entries } = await buildDossier(org.id, invoice.id, TODAY, { name: 'Maître Alpha', office: 'Étude Alpha' });
    const names = Object.keys((await JSZip.loadAsync(zip)).files).sort();
    expect(names).toEqual([
      '00-fiche-de-synthese.pdf',
      '01-decompte.csv',
      '02-facture-F-1011.pdf',
      '03-cgv-CGV_atelier.pdf',
      '04-relance-relance-F-1011.txt',
    ]);
    expect(entries.map((e) => e.order)).toEqual([0, 1, 2, 3, 4]);
    expect(summaryPdf.subarray(0, 5).toString()).toBe('%PDF-');
    const z = await JSZip.loadAsync(zip);
    expect(await z.file('02-facture-F-1011.pdf')!.async('string')).toBe('contenu F-1011.pdf');
    expect(await z.file('01-decompte.csv')!.async('string')).toContain('Facture F-1011;12300,00');
  });

  it('planEntries décrit les pièces sans lire les fichiers', () => {
    const entries = planEntries([
      { type: 'RELANCE', originalName: 'r.txt', createdAt: new Date('2026-10-02'), disputeId: null },
      { type: 'FACTURE', originalName: 'f.pdf', createdAt: new Date('2026-10-01'), disputeId: null },
      { type: 'AUTRE', originalName: 'litige.pdf', createdAt: new Date('2026-10-01'), disputeId: 'd' },
    ]);
    expect(entries.map((e) => e.fileName)).toEqual(['00-fiche-de-synthese.pdf', '01-decompte.csv', '02-facture-f.pdf', '03-relance-r.txt']);
    expect(entries[2]).toMatchObject({ label: 'Facture', source: 'PIECE' });
  });

  it('la fiche de synthèse contient parties, créance, procédure, chronologie et pièces', async () => {
    const { org, invoice } = await setup();
    const { entries } = await buildDossier(org.id, invoice.id, TODAY, { name: 'Maître Alpha', office: 'Étude Alpha' });
    const { loadSummaryData } = await import('@/server/procedure/archive');
    const text = summaryLines(await loadSummaryData(org.id, invoice.id, TODAY, { name: 'Maître Alpha', office: 'Étude Alpha' }), entries).join('\n');
    for (const expected of [
      'Dossier de recouvrement — facture F-1011',
      'Créancier', 'Atelier Vert', '732829320', '3 rue Verte, 69001 Lyon',
      'Débiteur', 'Studio Néon', '552100554',
      'Créance', '300,00', 'Procédure visée', 'art. L126-1',
      'Chronologie', '01/09/2026', 'Facture F-1011 : votre règlement est attendu', 'Litige signalé', 'Litige résolu',
      'Pièces', '02-facture-F-1011.pdf', 'Maître Alpha',
    ]) expect(text).toContain(expected);
    // Ordre chronologique.
    expect(text.indexOf('Paiement reçu')).toBeLessThan(text.indexOf('Litige résolu'));
  });

  it('pièce manquante sur le disque : erreur claire', async () => {
    const { org, invoice } = await setup();
    rmSync(path.join(dir(), 'CGV atelier.pdf'));
    await expect(buildDossier(org.id, invoice.id, TODAY, null)).rejects.toThrow(
      'La pièce « CGV atelier.pdf » est introuvable sur le serveur : ajoutez-la de nouveau.',
    );
  });

  it('pdfSafe garde l’euro et remplace les espaces fines', () => {
    expect(pdfSafe('1\u202F234,00 €')).toBe('1 234,00 €');
    expect(pdfSafe('l’équipe « ok » — œ')).toBe('l’équipe « ok » — œ');
    expect(pdfSafe('flèche → ✓')).toBe('flèche -> ?');
  });
});
