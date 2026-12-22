import { existsSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DraftValues } from '@/domain/draft';
import type { RawReading, ReadFn } from '@/server/ai/invoice-reader';
import { prisma } from '@/server/db';
import { getDashboard } from '@/server/invoice-view';
import { attachDraft, confirmDraft, countDrafts, discardDraft, getDraft, listDrafts, readDraft, receiveDraft } from '@/server/invoices/drafts';
import { loadOrgInvoiceStates } from '@/server/reminders/state';
import { createOrg, resetDb } from '../helpers/db';
import { buildInvoicePdf, invoiceXml, type XmlFields } from '../helpers/facture-pdf';

const ACTOR = 'marie@atelier.fr';
const RAW: RawReading = {
  kind: 'FACTURE', number: 'F-7001', currency: 'EUR', issueDate: '2026-10-01', dueDate: '2026-10-31', amountTtc: '900,00', alreadyPaid: null,
  sellerName: 'Atelier Vert', sellerSiren: '732829320', buyerName: 'Studio Néon', buyerSiren: null, buyerEmail: null,
};
let orgId: string;
let aiCalls: number;
const reader: ReadFn = async () => { aiCalls++; return RAW; };

const pdf = (bytes: Uint8Array, over: object = {}) => ({ bytes, originalName: 'facture.pdf', mimeType: 'application/pdf', source: 'DEPOT' as const, ...over });

/** Dépose puis lit une facture électronique. */
async function draftFrom(xml: XmlFields = {}, over: object = {}): Promise<string> {
  const { draftId } = await receiveDraft(orgId, pdf(await buildInvoicePdf({ text: 'Facture', xml: invoiceXml(xml) }), over), ACTOR);
  await readDraft(draftId, { reader });
  return draftId;
}
const valuesOf = async (id: string): Promise<DraftValues> => (await getDraft(orgId, id))!.values;

beforeEach(async () => {
  await resetDb();
  aiCalls = 0;
  orgId = (await createOrg()).id;
});

describe('receiveDraft', () => {
  it('même fichier déposé deux fois : une seule facture à vérifier', async () => {
    const bytes = await buildInvoicePdf({ text: 'Facture' });
    const a = await receiveDraft(orgId, pdf(bytes), ACTOR);
    const b = await receiveDraft(orgId, pdf(bytes, { source: 'EMAIL' }), 'e-mail');
    expect([a.outcome, b.outcome]).toEqual(['NOUVELLE', 'DEJA_RECUE']);
    expect(b.draftId).toBe(a.draftId);
    expect(await prisma.invoiceDraft.count()).toBe(1);
  });
  it('même fichier déposé deux fois en même temps : une seule ligne', async () => {
    const bytes = await buildInvoicePdf({ text: 'Facture' });
    const all = await Promise.all([1, 2, 3].map(() => receiveDraft(orgId, pdf(bytes), ACTOR)));
    expect(new Set(all.map((r) => r.draftId)).size).toBe(1);
    expect(all.filter((r) => r.outcome === 'NOUVELLE')).toHaveLength(1);
  });
  it('même fichier dans une autre entreprise : indépendant', async () => {
    const bytes = await buildInvoicePdf({ text: 'Facture' });
    const other = await createOrg({ siren: '552100554', name: 'Autre' });
    await receiveDraft(orgId, pdf(bytes), ACTOR);
    expect((await receiveDraft(other.id, pdf(bytes), ACTOR)).outcome).toBe('NOUVELLE');
  });
  it('contenu qui ne correspond pas au type, type refusé, fichier trop gros : erreur, rien en base', async () => {
    const bytes = new TextEncoder().encode('<html>');
    await expect(receiveDraft(orgId, pdf(bytes), ACTOR)).rejects.toThrow(/contenu/);
    await expect(receiveDraft(orgId, pdf(bytes, { mimeType: 'text/html' }), ACTOR)).rejects.toThrow(/PDF, PNG ou JPEG/);
    await expect(receiveDraft(orgId, pdf(new Uint8Array(10 * 1024 * 1024 + 1)), ACTOR)).rejects.toThrow(/10 Mo/);
    expect(await prisma.invoiceDraft.count()).toBe(0);
  });
  it('au-delà de 200 factures en attente : refus', async () => {
    await prisma.invoiceDraft.createMany({
      data: Array.from({ length: 200 }, (_, i) => ({ organisationId: orgId, source: 'DEPOT' as const, filePath: '', originalName: '', mimeType: 'application/pdf', sha256: `x${i}` })),
    });
    await expect(receiveDraft(orgId, pdf(await buildInvoicePdf({ text: 'a' })), ACTOR)).rejects.toThrow("Vérifiez d'abord les factures en attente (200 au plus).");
  });
});

describe('readDraft', () => {
  it('données jointes : lues sans appeler l’IA', async () => {
    const d = (await getDraft(orgId, await draftFrom()))!;
    expect(aiCalls).toBe(0);
    expect(d).toMatchObject({ status: 'A_VERIFIER', readBy: 'FACTUR_X', readError: null, existing: null, checks: { mustAck: [], toCheck: [] } });
    expect(d.values).toMatchObject({ number: 'F-5001', clientName: 'Dupont BTP', amountTtc: '1200,00' });
  });
  it('sans données jointes : lecture par l’IA, recoupée avec le texte', async () => {
    const { draftId } = await receiveDraft(orgId, pdf(await buildInvoicePdf({ text: 'Facture F-7001 Total 950,00' })), ACTOR);
    await readDraft(draftId, { reader });
    const d = (await getDraft(orgId, draftId))!;
    expect(d).toMatchObject({ readBy: 'IA', values: { number: 'F-7001', amountTtc: '900,00' } });
    expect(d.checks.toCheck).toEqual(['Montant à vérifier : il n’a pas été retrouvé tel quel dans le document.']);
  });
  it.each([
    ['en erreur', async () => { throw new Error('réseau'); }],
    ['qui refuse', async () => null],
  ])('lecteur %s : à compléter à la main', async (_n, failing) => {
    const { draftId } = await receiveDraft(orgId, pdf(await buildInvoicePdf({ text: 'a' })), ACTOR);
    await readDraft(draftId, { reader: failing as ReadFn });
    expect(await getDraft(orgId, draftId)).toMatchObject({ status: 'A_VERIFIER', readBy: null, readError: 'Lecture automatique impossible : complétez les champs.' });
  });
  it('pdf illisible : le formulaire s’ouvre, avec la raison', async () => {
    const { draftId } = await receiveDraft(orgId, pdf(new TextEncoder().encode('%PDF-1.4 bidon')), ACTOR);
    await readDraft(draftId, { reader });
    expect(await getDraft(orgId, draftId)).toMatchObject({ status: 'A_VERIFIER', readError: expect.stringContaining("n'a pas pu être ouvert") });
    expect(aiCalls).toBe(0);
  });
  it('expéditeur inconnu : rien n’est envoyé à l’IA sans accord', async () => {
    const { draftId } = await receiveDraft(orgId, pdf(await buildInvoicePdf({ text: 'a' }), { source: 'EMAIL', senderKnown: false, senderEmail: 'x@y.fr' }), 'e-mail');
    await readDraft(draftId, { reader });
    expect(aiCalls).toBe(0);
    expect(await getDraft(orgId, draftId)).toMatchObject({ status: 'A_VERIFIER', readBy: null });
    await readDraft(draftId, { reader, allowAi: true });
    expect(aiCalls).toBe(1);
    expect(await getDraft(orgId, draftId)).toMatchObject({ readBy: 'IA', readError: null });
  });
  it('deux lectures simultanées : un seul appel à l’IA ; lecture abandonnée reprise après 5 minutes', async () => {
    const { draftId } = await receiveDraft(orgId, pdf(await buildInvoicePdf({ text: 'a' })), ACTOR);
    await Promise.all([readDraft(draftId, { reader }), readDraft(draftId, { reader })]);
    expect(aiCalls).toBe(1);
    const now = new Date('2026-11-15T10:00:00Z');
    await prisma.invoiceDraft.update({ where: { id: draftId }, data: { status: 'RECUE', claimedAt: new Date('2026-11-15T09:56:00Z') } });
    await readDraft(draftId, { reader, now });
    expect(aiCalls).toBe(1);
    await readDraft(draftId, { reader, now: new Date('2026-11-15T10:02:00Z') });
    expect(aiCalls).toBe(2);
  });
});

describe('confirmDraft', () => {
  it('crée la facture et sa pièce, sur le fichier déjà enregistré', async () => {
    const id = await draftFrom({ prepaid: '200.00' });
    const r = await confirmDraft(orgId, id, { ...(await valuesOf(id)), clientEmail: 'compta@dupont.fr' }, false, ACTOR);
    const invoice = await prisma.invoice.findFirstOrThrow({ include: { client: true, payments: true, proofPieces: true } });
    const draft = await prisma.invoiceDraft.findUniqueOrThrow({ where: { id } });
    expect(r).toEqual({ invoiceId: invoice.id });
    expect(invoice).toMatchObject({ number: 'F-5001', amountTtc: 120000, dueDate: '2026-10-31', client: { name: 'Dupont BTP', email: 'compta@dupont.fr', siren: '552100554' } });
    expect(invoice.payments.map((p) => p.amount)).toEqual([20000]);
    expect(invoice.proofPieces).toMatchObject([{ type: 'FACTURE', source: 'IMPORT_PDF', filePath: draft.filePath, originalName: 'facture.pdf' }]);
    expect(draft).toMatchObject({ status: 'CONFIRMEE', invoiceId: invoice.id, decidedBy: ACTOR });
    expect((await prisma.auditEvent.findMany({ orderBy: { createdAt: 'asc' } })).map((e) => e.action)).toEqual(['FACTURE_RECUE', 'FACTURE_LUE', 'FACTURE_CONFIRMEE']);
  });
  it('deux confirmations simultanées : une facture, une pièce', async () => {
    const id = await draftFrom();
    const v = await valuesOf(id);
    const [a, b] = await Promise.all([confirmDraft(orgId, id, v, false, ACTOR), confirmDraft(orgId, id, v, false, ACTOR)]);
    expect(a).toEqual(b);
    expect([await prisma.invoice.count(), await prisma.proofPiece.count()]).toEqual([1, 1]);
  });
  it('deux documents au même numéro confirmés en même temps : le second est refusé', async () => {
    const [x, y] = [await draftFrom(), await draftFrom({ total: '999.00' })];
    const [vx, vy] = [await valuesOf(x), await valuesOf(y)];
    const results = await Promise.all([confirmDraft(orgId, x, vx, false, ACTOR), confirmDraft(orgId, y, vy, false, ACTOR)]);
    expect(results.filter((r) => 'error' in r)).toEqual([{ error: 'La facture F-5001 existe déjà : joignez ce document à son dossier.' }]);
    expect(await prisma.invoice.count()).toBe(1);
    expect(await countDrafts(orgId)).toBe(1);
  });
  it('numéro existant : refus, facture d’origine et client inchangés', async () => {
    const first = await draftFrom();
    await confirmDraft(orgId, first, await valuesOf(first), false, ACTOR);
    const id = await draftFrom({ total: '5000.00', buyerName: 'Autre client', buyerId: '' });
    expect((await getDraft(orgId, id))!.existing).toMatchObject({ number: 'F-5001' });
    expect(await confirmDraft(orgId, id, await valuesOf(id), false, ACTOR)).toEqual({ error: 'La facture F-5001 existe déjà : joignez ce document à son dossier.' });
    expect((await prisma.invoice.findFirstOrThrow()).amountTtc).toBe(120000);
    expect(await prisma.client.count()).toBe(1);
    expect((await getDraft(orgId, id))!.status).toBe('A_VERIFIER');
  });
  it('sans case cochée sur une facture fournisseur : refus, rien n’est créé', async () => {
    const id = await draftFrom({ sellerId: '552100554', sellerName: 'Bois & Co'.replace('&', '&amp;'), buyerId: '732829320' });
    const v = await valuesOf(id);
    expect(await confirmDraft(orgId, id, v, false, ACTOR)).toEqual({ error: 'Cochez la case de vérification pour confirmer cette facture.' });
    expect(await prisma.invoice.count()).toBe(0);
    expect(await confirmDraft(orgId, id, v, true, ACTOR)).toHaveProperty('invoiceId');
  });
  it.each([
    [{ number: ' ' }, /numéro/],
    [{ clientName: '' }, /client/],
    [{ amountTtc: '0' }, /montant nul/],
    [{ amountTtc: 'mille' }, /montant illisible/],
    [{ dueDate: '2026-09-01' }, /échéance antérieure/],
    [{ issueDate: '' }, /date/],
    [{ clientSiren: '123456789' }, /SIREN/],
    [{ clientEmail: 'dupont' }, /e-mail/],
  ])('valeurs refusées : %o', async (over, message) => {
    const id = await draftFrom();
    const r = await confirmDraft(orgId, id, { ...(await valuesOf(id)), ...over }, false, ACTOR);
    expect(r).toEqual({ error: expect.stringMatching(message) });
    expect(await prisma.invoice.count()).toBe(0);
  });
  it('facture à vérifier d’une autre entreprise : introuvable', async () => {
    const id = await draftFrom();
    const v = await valuesOf(id);
    const other = (await createOrg({ siren: '552100554', name: 'Autre' })).id;
    expect(await getDraft(other, id)).toBeNull();
    expect(await confirmDraft(other, id, v, true, ACTOR)).toHaveProperty('error');
    expect(await attachDraft(other, id, 'F-5001', false, ACTOR)).toHaveProperty('error');
    await discardDraft(other, id, ACTOR);
    expect((await getDraft(orgId, id))!.status).toBe('A_VERIFIER');
    expect(await prisma.invoice.count()).toBe(0);
  });
});

describe('attachDraft et discardDraft', () => {
  it('joint le document à la facture existante sans la modifier', async () => {
    const first = await draftFrom();
    const { invoiceId } = (await confirmDraft(orgId, first, await valuesOf(first), false, ACTOR)) as { invoiceId: string };
    const id = await draftFrom({ total: '5000.00' }, { source: 'EMAIL' });
    expect(await attachDraft(orgId, id, 'F-5001', false, ACTOR)).toEqual({ invoiceId });
    const invoice = await prisma.invoice.findFirstOrThrow({ include: { proofPieces: { orderBy: { createdAt: 'asc' } } } });
    expect(invoice.amountTtc).toBe(120000);
    expect(invoice.proofPieces.map((p) => p.source)).toEqual(['IMPORT_PDF', 'IMPORT_EMAIL']);
    expect(await attachDraft(orgId, id, 'F-5001', false, ACTOR)).toEqual({ invoiceId });
    expect(await prisma.proofPiece.count()).toBe(2);
  });
  it('numéro inconnu : rien à joindre', async () => expect(await attachDraft(orgId, await draftFrom(), 'F-404', false, ACTOR)).toHaveProperty('error'));
  it('écarter supprime le fichier et les données lues ; un nouveau dépôt la rouvre, pas un e-mail', async () => {
    const bytes = await buildInvoicePdf({ text: 'Facture', xml: invoiceXml() });
    const { draftId } = await receiveDraft(orgId, pdf(bytes), ACTOR);
    await readDraft(draftId, { reader });
    const { filePath } = await prisma.invoiceDraft.findUniqueOrThrow({ where: { id: draftId } });
    await discardDraft(orgId, draftId, ACTOR);
    expect(existsSync(filePath)).toBe(false);
    expect(await prisma.invoiceDraft.findUniqueOrThrow({ where: { id: draftId } })).toMatchObject({ status: 'ECARTEE', read: null, filePath: '' });
    expect(await listDrafts(orgId)).toEqual([]);
    expect((await receiveDraft(orgId, pdf(bytes, { source: 'EMAIL' }), 'e-mail')).outcome).toBe('DEJA_RECUE');
    expect(await receiveDraft(orgId, pdf(bytes), ACTOR)).toEqual({ draftId, outcome: 'NOUVELLE' });
    await readDraft(draftId, { reader });
    expect((await getDraft(orgId, draftId))!.values.number).toBe('F-5001');
  });
  it('fichier déjà confirmé puis redéposé : déjà enregistrée', async () => {
    const bytes = await buildInvoicePdf({ text: 'Facture', xml: invoiceXml() });
    const { draftId } = await receiveDraft(orgId, pdf(bytes), ACTOR);
    await readDraft(draftId, { reader });
    await confirmDraft(orgId, draftId, await valuesOf(draftId), false, ACTOR);
    expect((await receiveDraft(orgId, pdf(bytes), ACTOR)).outcome).toBe('DEJA_ENREGISTREE');
    expect(await prisma.proofPiece.count()).toBe(1);
  });
});

it('une facture à vérifier n’apparaît ni dans les totaux ni dans les relances', async () => {
  await draftFrom();
  const d = await getDashboard(orgId, '2026-11-15');
  expect([d.toCollect, d.invoices.length]).toEqual([0, 0]);
  expect(await loadOrgInvoiceStates(orgId)).toEqual([]);
});

it('adresse du client proposée par l’e-mail, sauf si le client est déjà connu avec la sienne', async () => {
  const id = await draftFrom({}, { source: 'EMAIL', suggestedClientEmail: 'jean@dupont.fr' });
  expect((await valuesOf(id)).clientEmail).toBe('jean@dupont.fr');
  await prisma.client.create({ data: { organisationId: orgId, name: 'Dupont BTP', siren: '552100554', email: 'compta@dupont.fr' } });
  expect((await valuesOf(id)).clientEmail).toBe('compta@dupont.fr');
});

describe('corrections de la relecture', () => {
  const VALUES: DraftValues = { number: 'F-9001', clientName: 'Carrefour City', clientSiren: '', clientEmail: '', issueDate: '2026-10-01', dueDate: '2026-10-31', amountTtc: '100,00', alreadyPaid: '' };

  it('joindre une facture fournisseur au dossier d’une facture : la case est aussi exigée', async () => {
    await prisma.client.create({ data: { organisationId: orgId, name: 'X', invoices: { create: { organisationId: orgId, number: 'F-5001', issueDate: '2026-10-01', dueDate: '2026-10-31', amountTtc: 100 } } } });
    const id = await draftFrom({ sellerId: '552100554', sellerName: 'Bois & Co' });
    expect(await attachDraft(orgId, id, 'F-5001', false, ACTOR)).toEqual({ error: expect.stringContaining('Cochez la case') });
    expect(await prisma.proofPiece.count()).toBe(0);
    expect(await attachDraft(orgId, id, 'F-5001', true, ACTOR)).toHaveProperty('invoiceId');
  });

  it('même nom de client, autre SIREN : refusé, le client existant ne change pas', async () => {
    await prisma.client.create({ data: { organisationId: orgId, name: 'Carrefour City', siren: '552100554', email: 'a@city.fr' } });
    const res = await confirmDraft(orgId, await draftFrom(), { ...VALUES, clientSiren: '732829320' }, true, ACTOR);
    expect(res).toEqual({ error: 'Un client « Carrefour City » existe déjà avec un autre SIREN : précisez le nom (ville, par exemple).' });
    expect(await prisma.client.findFirstOrThrow()).toMatchObject({ siren: '552100554', email: 'a@city.fr' });
    expect(await prisma.invoice.count()).toBe(0);
  });

  it('lecture interrompue deux fois : à compléter à la main, sans troisième essai', async () => {
    const { draftId } = await receiveDraft(orgId, pdf(await buildInvoicePdf({ text: 'Facture', xml: invoiceXml() })), ACTOR);
    await prisma.invoiceDraft.update({ where: { id: draftId }, data: { readAttempts: 2 } });
    await readDraft(draftId, { reader });
    expect(await getDraft(orgId, draftId)).toMatchObject({ status: 'A_VERIFIER', readBy: null, readError: expect.stringContaining('complétez les champs') });
  });
});
