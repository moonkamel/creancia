import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import DebtorPage from '@/app/d/[token]/page';
import { proposePlanAction } from '@/app/d/[token]/actions';
import { POST as downloadInvoice } from '@/app/d/[token]/facture/route';
import { addDays, todayParis } from '@/domain/dates';
import { prisma } from '@/server/db';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { debtorLink } from '@/server/tokens';
import { createOrg, resetDb } from '../helpers/db';

async function setup(siren = '732829320', number = 'F-1001') {
  const org = await createOrg({ siren, name: siren === '732829320' ? 'Atelier Vert' : 'Autre SARL' });
  await prisma.organisation.update({ where: { id: org.id }, data: { iban: 'FR7630006000011234567890189', bic: 'AGRIFRPP' } });
  await ensureScenario(org.id);
  await setActivation(org.id, true);
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Dupont BTP', commercant: 'OUI', email: 'compta@dupont.fr' } });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number, issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 90000 },
  });
  return { org, invoice };
}

const tokenOf = (invoiceId: string, now?: Date) => debtorLink(invoiceId, now).split('/d/')[1];
const render = async (token: string, search: Record<string, string> = {}) =>
  renderToStaticMarkup(await DebtorPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve(search) }));
const counts = async () => ({
  proofs: await prisma.proofPiece.count(),
  audits: await prisma.auditEvent.count(),
  payments: await prisma.payment.count(),
  plans: await prisma.paymentPlan.count(),
  disputes: await prisma.dispute.count(),
  messages: await prisma.message.count(),
});
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const initial = { done: null, error: null };
const inDays = (n: number) => addDays(todayParis(), n);

beforeEach(async () => {
  await resetDb();
});

describe('page de l’espace débiteur', () => {
  it("la page de l'espace ne modifie rien", async () => {
    const { invoice } = await setup();
    const before = await counts();
    const html = await render(tokenOf(invoice.id));
    expect(await counts()).toEqual(before);
    expect(html.replace(/<[^>]+>/g, '')).toContain('Dupont BTP doit 900,00 € à Atelier Vert');
    expect(html).toContain('FR76 3000 6000 0112 3456 7890 189');
    expect(html).toContain('AGRIFRPP');
    expect(html).toContain('Proposer un échéancier');
    expect(html).toContain('Signaler un problème sur cette facture');
    expect(html).toContain("rédigés avec l&#x27;aide d&#x27;une intelligence artificielle");
    expect(html).toContain('noindex');
  });

  it('sans paiement en ligne : pas de bouton de paiement, le virement reste', async () => {
    const { invoice } = await setup();
    const html = await render(tokenOf(invoice.id));
    expect(html).not.toContain('Payer maintenant');
    expect(html).toContain('virement');
  });

  it("jeton expiré : message clair, aucune donnée de facture", async () => {
    const { invoice } = await setup();
    const html = await render(tokenOf(invoice.id, new Date(Date.now() - 61 * 24 * 3600 * 1000)));
    expect(html).toContain("Ce lien n&#x27;est plus valable");
    expect(html).not.toContain('F-1001');
    expect(html).not.toContain('Dupont');
    expect(html).not.toContain('FR76');
  });

  it('facture soldée, échéancier en attente, retour de paiement', async () => {
    const { invoice } = await setup();
    const token = tokenOf(invoice.id);
    expect(await render(token, { paiement: 'merci' })).toContain('Merci, votre paiement est en cours de traitement.');
    await proposePlanAction(token, initial, form({ count: '5', firstDate: inDays(10) }));
    expect(await render(token)).toContain('Votre proposition a été transmise à Atelier Vert.');
    await prisma.payment.create({ data: { invoiceId: invoice.id, date: todayParis(), amount: 90000, source: 'MANUEL' } });
    expect(await render(token)).toContain('Cette facture est réglée. Merci.');
  });
});

describe('actions du débiteur', () => {
  it("un jeton n'agit que sur sa facture", async () => {
    const a = await setup();
    const b = await setup('552100554', 'B-1');
    const r = await proposePlanAction(tokenOf(a.invoice.id), initial, form({ count: '3', firstDate: inDays(5), invoiceId: b.invoice.id }));
    expect(r.error).toBeNull();
    expect(await prisma.paymentPlan.count({ where: { invoiceId: a.invoice.id } })).toBe(1);
    expect(await prisma.paymentPlan.count({ where: { invoiceId: b.invoice.id } })).toBe(0);
    expect(await prisma.proofPiece.count({ where: { invoiceId: a.invoice.id, type: 'PREUVE_RECEPTION' } })).toBe(1);
  });

  it('jeton falsifié : erreur, rien écrit', async () => {
    const { invoice } = await setup();
    const before = await counts();
    const token = tokenOf(invoice.id);
    const forged = `${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`;
    const r = await proposePlanAction(forged, initial, form({ count: '3', firstDate: inDays(5) }));
    expect(r.error).toContain("n'est plus valable");
    expect(await counts()).toEqual(before);
  });
});

describe('téléchargement de la facture', () => {
  const post = (token: string) => downloadInvoice(new Request(`http://localhost/d/${token}/facture`, { method: 'POST' }), { params: Promise.resolve({ token }) });

  it('avec la pièce FACTURE : 200 et preuve de consultation', async () => {
    const { org, invoice } = await setup();
    const dir = path.join(process.env.UPLOAD_DIR!, org.id);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'facture-test.pdf');
    await writeFile(file, '%PDF-1.4 test');
    await prisma.proofPiece.create({ data: { invoiceId: invoice.id, type: 'FACTURE', filePath: file, originalName: 'F-1001.pdf', source: 'UTILISATEUR' } });
    const res = await post(tokenOf(invoice.id));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(await res.text()).toBe('%PDF-1.4 test');
    expect(await prisma.proofPiece.count({ where: { type: 'PREUVE_RECEPTION' } })).toBe(1);
  });

  it('sans pièce FACTURE : 404, rien écrit ; jeton invalide : 404', async () => {
    const { invoice } = await setup();
    expect((await post(tokenOf(invoice.id))).status).toBe(404);
    expect((await post('nimporte.quoi')).status).toBe(404);
    expect(await prisma.proofPiece.count()).toBe(0);
  });
});

describe('espace débiteur : virement et paiement en cours', () => {
  it("proposition d'échéancier en examen : le RIB reste affiché", async () => {
    const { invoice } = await setup();
    await prisma.paymentPlan.create({
      data: { organisationId: invoice.organisationId, invoiceId: invoice.id, status: 'EN_ATTENTE', total: 90000, paidAtStart: 0 },
    });
    const html = await render(tokenOf(invoice.id));
    expect(html).toContain('FR76 3000 6000 0112 3456 7890 189');
  });

  it('retour de paiement en ligne : plus de bouton « Payer » en attendant la confirmation', async () => {
    const { org, invoice } = await setup();
    await prisma.organisation.update({ where: { id: org.id }, data: { stripeAccountId: 'acct_1', stripeChargesEnabled: true } });
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_rendu');
    expect(await render(tokenOf(invoice.id))).toContain('Payer maintenant');
    const html = await render(tokenOf(invoice.id), { paiement: 'merci' });
    expect(html).not.toContain('Payer maintenant');
    expect(html).toContain('votre paiement est en cours de traitement');
    vi.unstubAllEnvs();
  });
});
