import { readFile } from 'node:fs/promises';
import { beforeEach, describe, expect, it } from 'vitest';
import { letterBody, parseAddress, postalAddress } from '@/domain/letter';
import { prisma } from '@/server/db';
import { connectLetters, draftLetter, followLetters, letterStatus, sendLetter } from '@/server/letters/letters';
import { LetterRefusedError, mysendingbox, type LetterProvider, type LetterState } from '@/server/letters/mysendingbox';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { createOrg, resetDb } from '../helpers/db';

const now = new Date('2026-11-16T10:00:00Z');
const at = (hours: number) => new Date(now.getTime() + hours * 3600_000);
const PDF = new Uint8Array(Buffer.from('%PDF-1.4 preuve'));
let mails: OutgoingMail[];
const transport: MailTransport = { async send(m) { mails.push(m); return { id: 'x' }; } };
let posted: Array<{ key: string }>;
let failure: Error | null;
let state: Partial<LetterState>;
let price: number;
let test: boolean;
const full = (): LetterState => ({ id: 'l1', test, trackingNumber: '1A1', events: ['letter.accepted'], returnReason: null, filingProofUrl: null, receiptProofUrl: null, ...state });
const make = (): LetterProvider => ({
  test, price: async () => price,
  send: async (l) => { if (failure) throw failure; posted.push({ key: l.key }); return full(); },
  get: async () => full(), download: async () => PDF,
});
let orgId: string;
let invoiceId: string;
let clientId: string;
const send = async (o: Partial<{ price: number; test: boolean; digest: string }> = {}) => {
  const d = await draftLetter(orgId, invoiceId, now);
  return sendLetter(orgId, invoiceId, { shown: { price: 700, test, digest: d.ok ? d.digest : '', ...o }, actor: 'marie', now, make });
};
const letter = () => prisma.letter.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });

beforeEach(async () => {
  await resetDb();
  [mails, posted, failure, state, price, test] = [[], [], null, {}, 700, false];
  await prisma.referenceRate.createMany({ data: [{ start: '2026-01-01', bceRefiPct: 2.15, legalRateProPct: 3 }, { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 }] });
  orgId = (await createOrg()).id;
  await prisma.organisation.update({ where: { id: orgId }, data: { iban: 'FR7630006000011234567890189', address: '12 RUE DES LILAS, 35000 RENNES' } });
  await prisma.user.create({ data: { email: 'marie@atelier.fr', organisationId: orgId, memberships: { create: { organisationId: orgId } } } });
  clientId = (await prisma.client.create({ data: { organisationId: orgId, name: 'Dupont BTP', commercant: 'OUI', street: '1 rue du Port', postalCode: '35400', city: 'Saint-Malo' } })).id;
  invoiceId = (await prisma.invoice.create({ data: { organisationId: orgId, clientId, number: 'F-1001', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 480000 } })).id;
  expect(await connectLetters(orgId, 'live_abcdefghij', 'marie', make)).toBeNull();
});

describe('adresses', () => {
  it('lit l’adresse de l’entreprise', () => {
    expect(parseAddress('A', '12 rue des Lilas, 35000 Rennes')).toEqual({ name: 'A', lines: ['12 rue des Lilas'], postalCode: '35000', city: 'Rennes' });
    expect(parseAddress('A', '12 rue des Lilas 35000 RENNES CEDEX 7')).toBeNull();
    expect(parseAddress('A', 'Rennes')).toBeNull();
  });
  it('découpe les rues longues, refuse le reste', () => {
    expect(postalAddress({ name: 'A', street: 'Bâtiment B, zone artisanale de la Grande Lande, 125 avenue du Général de Gaulle', postalCode: '35000', city: 'Rennes' })!.lines).toHaveLength(2);
    expect(postalAddress({ name: 'A', street: '', postalCode: '35000', city: 'Rennes' })).toBeNull();
    expect(postalAddress({ name: 'A', street: '1 rue', postalCode: '3500', city: 'Rennes' })).toBeNull();
  });
});

describe('mise en demeure à poster', () => {
  it('ne cite des relances que si elles sont parties', () => {
    const body = 'Nos précédentes relances concernant la facture F-1 étant restées sans effet, payez.';
    expect(letterBody(body, true)).toBe(body);
    expect(letterBody(body, false)).toBe('La facture F-1 étant restée impayée, payez.');
  });
  it('dit le montant, le texte légal et où payer, sans lien', async () => {
    const d = await draftLetter(orgId, invoiceId, now);
    if (!d.ok) throw new Error(d.reason);
    const text = d.lines.join('\n');
    expect(text).toContain('La présente lettre vaut mise en demeure de payer');
    expect(text).toContain('FR76 3000 6000');
    expect(text).toContain('Saint-Malo');
    expect(text).not.toMatch(/https?:|présent message/);
    expect(text).toContain('La facture F-1001 étant restée impayée, nous vous mettons en demeure');
    expect(text).toContain('à compter de la réception de cette lettre');
    expect(d.pages).toBe(2);
    expect(d.claimed).toBeGreaterThan(480000);
  });
  it.each([
    ['adresse du client', () => prisma.client.updateMany({ data: { street: '' } }), 'CLIENT'],
    ['adresse de l’entreprise', () => prisma.organisation.updateMany({ data: { address: 'Rennes' } }), 'ENTREPRISE'],
    ['IBAN', () => prisma.organisation.updateMany({ data: { iban: null } }), 'IBAN'],
    ['litige', () => prisma.invoice.updateMany({ data: { contested: true } }), null],
    ['pas en retard', () => prisma.invoice.updateMany({ data: { dueDate: '2026-12-01' } }), null],
    ['litige après un acompte', async () => { await part(); await prisma.invoice.updateMany({ data: { contested: true } }); }, null],
    ['échéancier respecté', async () => { await part(); await plan('ACCEPTE'); }, null],
    ['échéancier proposé', async () => { await part(); await plan('EN_ATTENTE'); }, null],
    ['procédure collective après un acompte', async () => { await part(); await prisma.client.updateMany({ data: { collectiveProcedurePublishedAt: '2026-11-01' } }); }, null],
  ])('impossible : %s', async (_n, change, fix) => {
    await change();
    expect(await draftLetter(orgId, invoiceId, now)).toMatchObject({ ok: false, fix });
    expect(await send()).not.toBeNull();
    expect(posted).toEqual([]);
  });
});

const part = () => prisma.payment.create({ data: { invoiceId, date: '2026-10-20', amount: 10000, source: 'MANUEL' } });
const plan = (status: 'ACCEPTE' | 'EN_ATTENTE') => prisma.paymentPlan.create({ data: { organisationId: orgId, invoiceId, status, total: 470000, paidAtStart: 0, installments: { create: [{ rank: 1, dueDate: '2026-12-20', amount: 470000 }] } } });

describe('envoi', () => {
  it('page ouverte avec une clé d’essai : la clé réelle ne poste rien', async () => {
    expect(await send({ test: true })).toMatch(/clé/);
    expect(posted).toEqual([]);
  });
  it('lettre changée depuis l’affichage : rien ne part', async () => {
    const d = await draftLetter(orgId, invoiceId, now);
    if (!d.ok) throw new Error(d.reason);
    await part();
    expect(await send({ digest: d.digest })).toMatch(/a changé/);
    expect(posted).toEqual([]);
  });
  it('refus au second essai : l’issue du premier reste inconnue, le dirigeant est prévenu', async () => {
    failure = new Error('délai');
    await send();
    failure = new LetterRefusedError('Crédit épuisé');
    await followLetters(at(1), transport, make);
    expect((await letter()).error).toMatch(/Vérifiez votre compte MySendingBox avant de recommencer/);
    expect(mails.map((m) => m.text).join()).toMatch(/Vérifiez votre compte MySendingBox/);
  });
  it('une seule lettre par facture, clé jamais en clair', async () => {
    expect((await prisma.organisation.findFirstOrThrow()).letterKeyEnc).not.toContain('live_');
    await draftLetter(orgId, invoiceId, now);
    expect((await Promise.all([send(), send()])).filter((r) => r === null)).toHaveLength(1);
    expect(posted).toHaveLength(1);
    expect(await letter()).toMatchObject({ status: 'TRANSMIS', providerId: 'l1', trackingNumber: '1A1' });
  });
  it('prix plus élevé que celui accepté : rien ne part', async () => {
    price = 900;
    expect(await send({ price: 700 })).toMatch(/prix/);
    expect(await prisma.letter.count()).toBe(0);
  });
  it('refus certain : échec, on peut recommencer', async () => {
    failure = new LetterRefusedError('adresse refusée');
    expect(await send()).toBe('adresse refusée');
    failure = null;
    expect(await send()).toBeNull();
  });
  it('issue incertaine : même clé rejouée, puis abandon avant 24 h', async () => {
    failure = new Error('délai');
    expect(await send()).toBeNull();
    const { id } = await letter();
    failure = null;
    await followLetters(at(1), transport, make);
    expect(posted).toEqual([{ key: id }]);
    await prisma.letter.updateMany({ data: { providerId: null, status: 'ENVOI_EN_COURS' } });
    await followLetters(at(21), transport, make);
    expect(posted).toHaveLength(1);
    expect(await letter()).toMatchObject({ status: 'ECHEC', closedAt: at(21) });
  });
});

describe('suivi', () => {
  it('range les preuves au dossier une seule fois et prévient', async () => {
    await send();
    state = { events: ['letter.sent', 'letter.filing_proof'], filingProofUrl: 'https://x.fr/a.pdf' };
    await followLetters(at(4), transport, make);
    await followLetters(at(5), transport, make);
    expect(await letter()).toMatchObject({ status: 'DEPOSE', filingProof: true });
    state = { events: ['letter.sent', 'letter.distributed'], filingProofUrl: 'https://x.fr/a.pdf', receiptProofUrl: 'https://x.fr/b.pdf' };
    await followLetters(at(48), transport, make);
    await followLetters(at(96), transport, make);
    expect(await letter()).toMatchObject({ status: 'DISTRIBUE', receiptProof: true, closedAt: at(48) });
    const pieces = await prisma.proofPiece.findMany({ where: { type: 'MISE_EN_DEMEURE' } });
    expect(pieces).toHaveLength(3);
    expect(await readFile(pieces[0].filePath, 'utf8')).toMatch(/^%PDF/);
    expect(mails.map((m) => m.subject)).toEqual(['Recommandé à Dupont BTP : distribué']);
  });
  it('un essai n’est jamais une preuve', async () => {
    test = true;
    await send();
    state = { events: ['letter.filing_proof'], filingProofUrl: 'https://x.fr/a.pdf' };
    await followLetters(at(4), transport, make);
    expect(await prisma.proofPiece.count()).toBe(0);
  });
  it('retour à l’envoyeur prioritaire', () => {
    expect(letterStatus(['letter.sent', 'letter.waiting_to_be_withdrawn', 'letter.returned_to_sender'])).toBe('RETOURNE');
    expect(letterStatus([])).toBe('TRANSMIS');
  });
});

describe('MySendingBox', () => {
  it('envoie en recommandé avec la clé d’idempotence', async () => {
    let seen: RequestInit | undefined;
    const p = mysendingbox('live_abcdefghij', (async (_u: string, init: RequestInit) => { seen = init; return Response.json({ _id: 'l9', mode: 'live' }); }) as unknown as typeof fetch);
    const a = { name: 'Dupont', lines: ['1 rue du Port'], postalCode: '35400', city: 'Saint-Malo' };
    expect(await p.send({ key: 'k1', to: a, from: a, pdf: PDF, description: 'd' })).toMatchObject({ id: 'l9', test: false });
    const form = seen!.body as FormData;
    expect((seen!.headers as Record<string, string>)['idempotency-key']).toBe('k1');
    expect(['postage_type', 'to.address_line1', 'to.address_city', 'source_file_type'].map((k) => form.get(k))).toEqual(['lrar', '1 rue du Port', 'Saint-Malo', 'file']);
  });
  it('ne donne pas la clé aux autres serveurs', async () => {
    let headers: unknown;
    const p = mysendingbox('live_abcdefghij', (async (_u: string, init: RequestInit) => { headers = init.headers; return new Response(PDF); }) as unknown as typeof fetch);
    await p.download('https://stockage.exemple.fr/a.pdf');
    expect(headers).toEqual({});
    await expect(p.download('http://api.mysendingbox.fr/a.pdf')).rejects.toThrow();
  });
});
