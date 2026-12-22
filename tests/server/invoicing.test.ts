import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { parseInvoice, pennylane } from '@/server/invoicing/pennylane';
import { connectInvoicing, disconnectInvoicing, syncInvoicingOrg } from '@/server/invoicing/sync';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { createOrg, resetDb } from '../helpers/db';

const TOKEN = 'jeton-de-test-pennylane';
const now = new Date('2026-11-15T10:00:00Z');
const invoice = (o: Record<string, unknown> = {}) => ({
  id: 42, invoice_number: 'F-2026-001', currency: 'EUR', amount: '1200.0', date: '2026-09-01', deadline: '2026-10-01', paid: false, status: 'late', draft: false,
  remaining_amount_with_tax: '1200.0', customer: { id: 7, url: 'x' }, ...o,
});
const customer = { name: 'Dupont BTP', reg_no: '55210055400013', emails: ['compta@dupont.fr'], phone: '06 12 34 56 78', billing_address: { address: '1 rue du Port', postal_code: '35000', city: 'Rennes', country_alpha2: 'FR' } };

let items: unknown[];
let calls: string[];
let status: number;
const fetchImpl = (async (url: string, init: RequestInit) => {
  calls.push(url);
  expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
  if (status !== 200) return new Response('{}', { status });
  if (url.includes('/customers/')) return Response.json(customer);
  return Response.json({ items, has_more: false, next_cursor: null });
}) as unknown as typeof fetch;
const make = (token: string) => pennylane(token, fetchImpl, async () => {});
let orgId: string;
const sync = () => syncInvoicingOrg(orgId, now, make);
const paidOf = async () => (await prisma.payment.findMany({ orderBy: { recordedAt: 'asc' } })).map((p) => [p.source, p.amount]);

beforeEach(async () => {
  await resetDb();
  items = [invoice()];
  calls = [];
  status = 200;
  orgId = (await createOrg()).id;
  expect(await connectInvoicing(orgId, TOKEN, 'marie', make(TOKEN))).toBeNull();
});

describe('jeton', () => {
  it('chiffré, illisible pour une autre entreprise ou s’il est modifié', async () => {
    const link = await prisma.invoicingLink.findUniqueOrThrow({ where: { organisationId: orgId } });
    expect(link.tokenEnc).not.toContain(TOKEN);
    expect(JSON.stringify(await prisma.auditEvent.findMany())).not.toContain(TOKEN);
    const sealed = encryptSecret('x', 'a');
    expect(decryptSecret(sealed, 'a')).toBe('x');
    expect(() => decryptSecret(sealed, 'b')).toThrow();
    expect(() => decryptSecret(sealed.replace(/^v1\.(.)/, (_m, c) => `v1.${c === 'A' ? 'B' : 'A'}`), 'a')).toThrow();
  });
  it('refusé par Pennylane : rien n’est enregistré', async () => {
    await disconnectInvoicing(orgId, 'marie');
    status = 401;
    expect(await connectInvoicing(orgId, TOKEN, 'marie', make(TOKEN))).toMatch(/refuse ce jeton/);
    expect(await prisma.invoicingLink.count()).toBe(0);
  });
});

describe('lecture d’une facture Pennylane', () => {
  it.each([
    ['brouillon', { draft: true }], ['avoir', { status: 'credit_note' }], ['devis', { status: 'estimate_pending' }], ['devise', { currency: 'USD' }],
    ['sans numéro', { invoice_number: null }], ['reste inconnu', { remaining_amount_with_tax: null }], ['montant négatif', { amount: '-10.0' }],
  ])('ignorée : %s', (_n, o) => expect(parseInvoice(invoice(o))).toBeNull());
  it('montants en centimes, sans erreur d’arrondi', () => {
    expect(parseInvoice(invoice({ amount: '230.32', remaining_amount_with_tax: '0.29', status: 'partially_paid' }))).toMatchObject({ amount: 23032, remaining: 29 });
  });
});

describe('synchronisation', () => {
  it('importe la facture due et son client, une seule fois', async () => {
    expect(await sync()).toEqual({ created: 1, paid: 0, skipped: 0 });
    expect(await sync()).toEqual({ created: 0, paid: 0, skipped: 0 });
    expect(await prisma.invoice.findMany({ include: { client: true } })).toMatchObject([
      { number: 'F-2026-001', amountTtc: 120000, dueDate: '2026-10-01', client: { siren: '552100554', email: 'compta@dupont.fr', phone: '+33612345678', street: '1 rue du Port', postalCode: '35000', city: 'Rennes' } },
    ]);
    expect((await prisma.invoicingLink.findUniqueOrThrow({ where: { organisationId: orgId } })).syncedAt).toEqual(now);
  });
  it('une facture déjà réglée et inconnue n’est pas importée', async () => {
    items = [invoice({ paid: true, status: 'paid', remaining_amount_with_tax: '0.0' })];
    expect(await sync()).toEqual({ created: 0, paid: 0, skipped: 0 });
  });
  it('un règlement arrête les relances prévues', async () => {
    await sync();
    items = [invoice({ status: 'paid', paid: true, remaining_amount_with_tax: '0.0' })];
    expect(await sync()).toMatchObject({ paid: 1 });
    expect(await paidOf()).toEqual([['FACTURATION', 120000]]);
    expect(await sync()).toMatchObject({ paid: 0 });
  });
  it('le même règlement déjà noté n’est pas compté deux fois', async () => {
    await sync();
    const i = await prisma.invoice.findFirstOrThrow();
    await prisma.payment.create({ data: { invoiceId: i.id, date: '2026-11-10', amount: 50000, source: 'BANQUE' } });
    items = [invoice({ status: 'partially_paid', remaining_amount_with_tax: '700.0' })];
    await sync();
    expect(await paidOf()).toEqual([['BANQUE', 50000]]);
    items = [invoice({ status: 'paid', paid: true, remaining_amount_with_tax: '0.0' })];
    await sync();
    expect(await paidOf()).toEqual([['BANQUE', 50000], ['FACTURATION', 70000]]);
  });
  it('un virement vu par la banque mais pas encore par le logiciel n’est pas effacé', async () => {
    items = [invoice({ status: 'partially_paid', remaining_amount_with_tax: '700.0' })];
    await sync();
    const i = await prisma.invoice.findFirstOrThrow();
    await prisma.payment.create({ data: { invoiceId: i.id, date: '2026-11-10', amount: 70000, source: 'BANQUE' } });
    await sync();
    expect(await paidOf()).toEqual([['FACTURATION', 50000], ['BANQUE', 70000]]);
  });
  it('règlement annulé dans le logiciel : seule sa part est retirée', async () => {
    await sync();
    const i = await prisma.invoice.findFirstOrThrow();
    await prisma.payment.create({ data: { invoiceId: i.id, date: '2026-11-10', amount: 20000, source: 'MANUEL' } });
    items = [invoice({ status: 'paid', paid: true, remaining_amount_with_tax: '0.0' })];
    await sync();
    items = [invoice()];
    await sync();
    expect(await paidOf()).toEqual([['MANUEL', 20000]]);
  });
  it('facture annulée par un avoir : soldée sans parler de paiement', async () => {
    await sync();
    items = [invoice({ status: 'cancelled', remaining_amount_with_tax: '0.0' })];
    await sync();
    expect(await paidOf()).toEqual([['AVOIR', 120000]]);
  });
  it('rattache une facture déjà importée d’un tableau, sans toucher à l’e-mail corrigé', async () => {
    const client = await prisma.client.create({ data: { organisationId: orgId, name: 'DUPONT', email: 'bon@dupont.fr' } });
    await prisma.invoice.create({ data: { organisationId: orgId, clientId: client.id, number: 'F-2026-001', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 120000 } });
    expect(await sync()).toMatchObject({ created: 0 });
    expect(await prisma.invoice.findMany({ include: { client: true } })).toMatchObject([{ externalRef: 'pennylane:42', client: { name: 'DUPONT', email: 'bon@dupont.fr' } }]);
  });
  it('réglée chez Pennylane, virement retiré ici : elle ne redevient pas due', async () => {
    await sync();
    const i = await prisma.invoice.findFirstOrThrow();
    await prisma.payment.create({ data: { invoiceId: i.id, date: '2026-11-10', amount: 120000, source: 'BANQUE' } });
    items = [invoice({ status: 'paid', paid: true, remaining_amount_with_tax: '0.0' })];
    await sync();
    await prisma.payment.deleteMany();
    await sync();
    expect(await paidOf()).toEqual([['FACTURATION', 120000]]);
  });
  it('facture recréée sous un autre identifiant : l’acompte n’est pas ajouté deux fois', async () => {
    const partial = { status: 'partially_paid', remaining_amount_with_tax: '700.0' };
    items = [invoice(partial)];
    await sync();
    items = [invoice({ id: 99, ...partial })];
    await sync();
    expect(await paidOf()).toEqual([['FACTURATION', 50000]]);
  });
  it.each([
    ['échéance incohérente', { deadline: '2026-08-01' }], ['archivée', { status: 'archived' }],
  ])('facture suivie, %s : le règlement est tout de même pris', async (_n, odd) => {
    await sync();
    items = [invoice({ status: 'paid', paid: true, remaining_amount_with_tax: '0.0', ...odd })];
    await sync();
    expect(await paidOf()).toEqual([['FACTURATION', 120000]]);
    expect(await prisma.invoice.findFirstOrThrow()).toMatchObject({ issueDate: '2026-09-01', dueDate: '2026-10-01' });
  });
  it('jeton retiré : l’erreur est gardée, la date de lecture ne bouge pas', async () => {
    await sync();
    status = 403;
    expect(await syncInvoicingOrg(orgId, new Date('2026-11-16T10:00:00Z'), make)).toMatchObject({ error: expect.stringMatching(/refuse/) });
    expect(await prisma.invoicingLink.findUnique({ where: { organisationId: orgId } })).toMatchObject({ syncedAt: now, error: expect.stringMatching(/refuse/) });
  });
  it('pagination : toutes les pages, ou rien', async () => {
    const pages = [{ items: [invoice()], has_more: true, next_cursor: 'c2' }, { items: [invoice({ id: 43, invoice_number: 'F-2' })], has_more: false, next_cursor: null }];
    const p = pennylane(TOKEN, (async (url: string) => Response.json(url.includes('cursor=c2') ? pages[1] : pages[0])) as unknown as typeof fetch);
    expect((await p.listInvoices('2025-01-01')).map((i) => i.number)).toEqual(['F-2026-001', 'F-2']);
  });
});
