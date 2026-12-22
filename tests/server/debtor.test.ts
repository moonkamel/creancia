import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { getDebtorView } from '@/server/debtor/view';
import { proposePlan, recordDebtorProof, reportDispute, startCheckout } from '@/server/debtor/actions';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import type { PaymentGateway } from '@/server/payments/gateway';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { createOrg, resetDb } from '../helpers/db';

const CLIENT_EMAIL = 'compta@dupont.fr';
const BOSS_EMAIL = 'marie@atelier.fr';
const TODAY = '2026-11-15';
let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: `id-${sent.length}` }; } };
const toBoss = () => sent.filter((m) => m.to === BOSS_EMAIL);
const toClient = () => sent.filter((m) => m.to === CLIENT_EMAIL);

let checkouts: Array<{ accountId: string; amount: number; invoiceId: string; installmentId: string | null }>;
const gateway: PaymentGateway = {
  async createAccount() { return 'acct_x'; },
  async onboardingLink() { return 'https://connect.example/onboarding'; },
  async chargesEnabled() { return true; },
  async createCheckout(accountId, c) {
    checkouts.push({ accountId, amount: c.amount, invoiceId: c.invoiceId, installmentId: c.installmentId });
    return { url: 'https://checkout.example/s_1', sessionId: 'cs_1' };
  },
  async listPaidSessions() { return []; },
  async listPendingDebits() { return []; },
};

async function setup(opts: { amountTtc?: number; planMax?: number } = {}) {
  const org = await createOrg();
  await prisma.organisation.update({
    where: { id: org.id },
    data: { iban: 'FR7630006000011234567890189', planMaxInstallments: opts.planMax ?? 3, stripeAccountId: 'acct_1', stripeChargesEnabled: true },
  });
  await prisma.user.create({ data: { email: BOSS_EMAIL, organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  const scenario = await ensureScenario(org.id);
  await setActivation(org.id, true);
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Dupont BTP', commercant: 'OUI', email: CLIENT_EMAIL } });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1001', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: opts.amountTtc ?? 90000 },
  });
  const pending = await prisma.message.create({
    data: {
      organisationId: org.id, invoiceId: invoice.id, stepId: scenario.steps.find((s) => s.kind === 'RELANCE')!.id, kind: 'RELANCE',
      status: 'PLANIFIE', subject: 's', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: '2026-11-16',
    },
  });
  return { org, invoice, pending };
}

const counts = async () => ({
  proofs: await prisma.proofPiece.count(),
  audits: await prisma.auditEvent.count(),
  payments: await prisma.payment.count(),
  plans: await prisma.paymentPlan.count(),
  disputes: await prisma.dispute.count(),
  messages: await prisma.message.count({ where: { status: 'ANNULE' } }),
});

describe('espace débiteur (serveur)', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
    checkouts = [];
  });

  it('échéancier dans la limite : accepté, mensualités créées, relance prévue annulée, e-mails', async () => {
    const { invoice, pending } = await setup();
    const r = await proposePlan(invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport);
    expect(r.ok).toBe(true);
    const plan = await prisma.paymentPlan.findFirstOrThrow({ include: { installments: { orderBy: { rank: 'asc' } } } });
    expect(plan.status).toBe('ACCEPTE');
    expect(plan.total).toBe(90000);
    expect(plan.installments.map((i) => [i.dueDate, i.amount])).toEqual([['2026-11-20', 30000], ['2026-12-20', 30000], ['2027-01-20', 30000]]);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('ANNULE');
    expect(toBoss()).toHaveLength(1);
    expect(toBoss()[0].text).toContain('F-1001');
    expect(toClient()).toHaveLength(1);
    expect(toClient()[0].text).toContain('20/12/2026');
    expect(toClient()[0].text).toContain('FR76 3000 6000 0112 3456 7890 189');
  });

  it('échéancier au-delà de la limite : soumis à l’entreprise', async () => {
    const { invoice } = await setup();
    expect((await proposePlan(invoice.id, { count: 4, firstDate: '2026-11-20' }, TODAY, transport)).ok).toBe(true);
    expect((await prisma.paymentPlan.findFirstOrThrow()).status).toBe('EN_ATTENTE');
    expect(toBoss()[0].subject).toContain('examiner');
  });

  it('refuse un échéancier sur une facture soldée, contestée ou ayant déjà un échéancier', async () => {
    const { invoice } = await setup();
    await proposePlan(invoice.id, { count: 2, firstDate: '2026-11-20' }, TODAY, transport);
    const before = await counts();
    expect(await proposePlan(invoice.id, { count: 2, firstDate: '2026-11-20' }, TODAY, transport)).toEqual({ ok: false, error: 'Un échéancier est déjà en place pour cette facture.' });
    expect(await counts()).toEqual(before);

    const second = await prisma.invoice.create({
      data: { organisationId: invoice.organisationId, clientId: invoice.clientId, number: 'F-1002', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 90000, contested: true },
    });
    expect(await proposePlan(second.id, { count: 2, firstDate: '2026-11-20' }, TODAY, transport)).toEqual({
      ok: false, error: "Vous avez signalé un problème sur cette facture : l'entreprise reviendra vers vous.",
    });
    await prisma.invoice.update({ where: { id: second.id }, data: { contested: false } });
    await prisma.payment.create({ data: { invoiceId: second.id, date: TODAY, amount: 90000, source: 'MANUEL' } });
    expect(await proposePlan(second.id, { count: 2, firstDate: '2026-11-20' }, TODAY, transport)).toEqual({ ok: false, error: 'Cette facture est déjà réglée.' });
    expect(await prisma.paymentPlan.count()).toBe(1);
  });

  it('refuse une proposition hors limites de calendrier', async () => {
    const { invoice } = await setup();
    expect(await proposePlan(invoice.id, { count: 3, firstDate: '2027-03-01' }, TODAY, transport)).toEqual({
      ok: false, error: 'La première échéance doit tomber dans les 30 prochains jours.',
    });
    expect(await prisma.paymentPlan.count()).toBe(0);
  });

  it('litige « déjà payé » : facture contestée, pièces, relance annulée, dirigeant prévenu', async () => {
    const { invoice, pending } = await setup();
    const file = new File([Buffer.from('%PDF-1.4 virement')], 'virement.pdf', { type: 'application/pdf' });
    const r = await reportDispute(invoice.id, { reason: 'DEJA_PAYE', comment: 'Réglé le 3/11 par virement', files: [file] }, TODAY, transport);
    expect(r.ok).toBe(true);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).contested).toBe(true);
    const d = await prisma.dispute.findFirstOrThrow({ include: { pieces: true } });
    expect(d.status).toBe('OUVERT');
    expect(d.pieces).toHaveLength(1);
    expect(d.pieces[0].source).toBe('DEBITEUR');
    expect((await prisma.message.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('ANNULE');
    expect(toBoss()[0].text).toContain('Déjà payé');
    expect(toBoss()[0].text).toContain('Réglé le 3/11 par virement');
  });

  it('refuse un second litige, un motif « autre » sans commentaire, plus de 3 pièces', async () => {
    const { invoice } = await setup();
    expect(await reportDispute(invoice.id, { reason: 'AUTRE', comment: '  ', files: [] }, TODAY, transport)).toEqual({
      ok: false, error: 'Expliquez le problème en quelques mots.',
    });
    const f = () => new File([Buffer.from('%PDF')], 'p.pdf', { type: 'application/pdf' });
    expect((await reportDispute(invoice.id, { reason: 'NON_LIVRE', comment: '', files: [f(), f(), f(), f()] }, TODAY, transport)).ok).toBe(false);
    expect(await prisma.dispute.count()).toBe(0);
    expect((await reportDispute(invoice.id, { reason: 'NON_LIVRE', comment: '', files: [] }, TODAY, transport)).ok).toBe(true);
    const before = await counts();
    expect((await reportDispute(invoice.id, { reason: 'NON_LIVRE', comment: '', files: [] }, TODAY, transport)).ok).toBe(false);
    expect(await counts()).toEqual(before);
  });

  it('preuve de consultation créée une seule fois', async () => {
    const { invoice } = await setup();
    await recordDebtorProof(invoice.id, 'PDF', new Date('2026-11-15T09:00:00Z'));
    await recordDebtorProof(invoice.id, 'ECHEANCIER', new Date('2026-11-15T09:05:00Z'));
    const pieces = await prisma.proofPiece.findMany({ where: { type: 'PREUVE_RECEPTION' } });
    expect(pieces).toHaveLength(1);
    expect(pieces[0].source).toBe('DEBITEUR');
  });

  it('preuve de consultation : deux actions simultanées ne créent qu’une preuve', async () => {
    const { invoice } = await setup();
    await Promise.all([
      recordDebtorProof(invoice.id, 'PDF', new Date('2026-11-15T09:00:00Z')),
      recordDebtorProof(invoice.id, 'PAIEMENT', new Date('2026-11-15T09:00:00Z')),
      recordDebtorProof(invoice.id, 'ECHEANCIER', new Date('2026-11-15T09:00:00Z')),
    ]);
    expect(await prisma.proofPiece.count({ where: { type: 'PREUVE_RECEPTION' } })).toBe(1);
  });

  it('litige en double : les pièces du second envoi ne restent pas sur le disque', async () => {
    const { invoice } = await setup();
    const dir = path.join(process.env.UPLOAD_DIR ?? './uploads/test', invoice.organisationId);
    const pdf = () => new File([Buffer.from('%PDF-1.4 bon')], 'bon.pdf', { type: 'application/pdf' });
    const results = await Promise.all([
      reportDispute(invoice.id, { reason: 'NON_CONFORME', comment: '', files: [pdf()] }, TODAY, transport),
      reportDispute(invoice.id, { reason: 'NON_CONFORME', comment: '', files: [pdf()] }, TODAY, transport),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const kept = (await prisma.proofPiece.findMany({ where: { invoiceId: invoice.id, source: 'DEBITEUR', type: 'AUTRE' } })).map((p) => path.basename(p.filePath));
    expect((await readdir(dir)).sort()).toEqual(kept.sort());
  });

  it('getDebtorView ne modifie rien et décrit la facture', async () => {
    const { invoice } = await setup();
    const before = await counts();
    const v = await getDebtorView(invoice.id, TODAY);
    expect(await counts()).toEqual(before);
    expect(v!.state).toBe('A_PAYER');
    expect(v!.outstanding).toBe(90000);
    expect(v!.charges).toBeNull(); // aucune relance ferme n'a été envoyée
    expect(v!.reference).toBe('F-1001');
  });

  it('paiement en ligne : montant du solde, puis de la prochaine mensualité', async () => {
    const { invoice } = await setup();
    const r = await startCheckout(invoice.id, gateway, 'https://app.example/d/jeton', TODAY);
    expect(r).toMatchObject({ ok: true, url: 'https://checkout.example/s_1' });
    expect(checkouts[0]).toEqual({ accountId: 'acct_1', amount: 90000, invoiceId: invoice.id, installmentId: null });
    await proposePlan(invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport);
    await startCheckout(invoice.id, gateway, 'https://app.example/d/jeton', TODAY);
    expect(checkouts[1].amount).toBe(30000);
    expect(checkouts[1].installmentId).not.toBeNull();
  });

  it('refuse le paiement en ligne d’une facture soldée ou sans passerelle', async () => {
    const { invoice } = await setup();
    expect((await startCheckout(invoice.id, null, 'https://app.example/d/jeton', TODAY)).ok).toBe(false);
    await prisma.payment.create({ data: { invoiceId: invoice.id, date: TODAY, amount: 90000, source: 'MANUEL' } });
    expect(await startCheckout(invoice.id, gateway, 'https://app.example/d/jeton', TODAY)).toEqual({ ok: false, error: 'Cette facture est déjà réglée.' });
    expect(checkouts).toHaveLength(0);
  });

  it('deux propositions simultanées : un seul échéancier ; deux litiges simultanés : un seul', async () => {
    const { invoice } = await setup();
    const results = await Promise.all([
      proposePlan(invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport),
      proposePlan(invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.paymentPlan.count()).toBe(1);
    const second = await prisma.invoice.create({
      data: { organisationId: invoice.organisationId, clientId: invoice.clientId, number: 'F-1002', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 50000 },
    });
    const other = { invoice: second };
    const disputes = await Promise.all([
      reportDispute(other.invoice.id, { reason: 'NON_CONFORME', comment: '', files: [] }, TODAY, transport),
      reportDispute(other.invoice.id, { reason: 'NON_CONFORME', comment: '', files: [] }, TODAY, transport),
    ]);
    expect(disputes.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.dispute.count()).toBe(1);
  });

  it('après un échéancier rompu, une nouvelle proposition est soumise à l’entreprise', async () => {
    const { invoice } = await setup();
    await proposePlan(invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport);
    await prisma.paymentPlan.updateMany({ data: { status: 'ROMPU' } });
    expect(await proposePlan(invoice.id, { count: 2, firstDate: '2026-11-20' }, TODAY, transport)).toMatchObject({ ok: true });
    expect(await prisma.paymentPlan.findFirstOrThrow({ where: { status: { not: 'ROMPU' } } })).toMatchObject({ status: 'EN_ATTENTE' });
  });

  it('pièces de litige : 10 Mo au total', async () => {
    const { invoice } = await setup();
    const big = () => new File([Buffer.alloc(4 * 1024 * 1024)], 'photo.pdf', { type: 'application/pdf' });
    const r = await reportDispute(invoice.id, { reason: 'NON_CONFORME', comment: '', files: [big(), big(), big()] }, TODAY, transport);
    expect(r).toEqual({ ok: false, error: 'Pièces trop volumineuses : 10 Mo au total.' });
    expect(await prisma.dispute.count()).toBe(0);
  });

  it('paiement en ligne : panne Stripe ou montant trop faible → message clair', async () => {
    const { invoice } = await setup();
    const broken: PaymentGateway = { ...gateway, async createCheckout() { throw new Error('Stripe indisponible'); } };
    expect(await startCheckout(invoice.id, broken, 'https://app.example/d/jeton', TODAY)).toEqual({
      ok: false, error: 'Le paiement en ligne est momentanément indisponible : vous pouvez régler par virement.',
    });
    await prisma.payment.create({ data: { invoiceId: invoice.id, date: TODAY, amount: 89970, source: 'MANUEL' } });
    expect(await startCheckout(invoice.id, gateway, 'https://app.example/d/jeton', TODAY)).toMatchObject({ ok: false });
    expect(checkouts).toHaveLength(0);
  });
});


describe('échéancier et pénalités déjà réclamées', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
    checkouts = [];
  });

  it("pénalités réclamées hors échéancier : montant conservé et dirigeant averti", async () => {
    const { org, invoice } = await setup();
    await prisma.referenceRate.createMany({ data: [{ start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 }] });
    const step = await prisma.scenarioStep.findFirstOrThrow({ where: { scenario: { organisationId: org.id }, kind: 'RELANCE_FERME' } });
    await prisma.message.create({
      data: {
        organisationId: org.id, invoiceId: invoice.id, stepId: step.id, kind: 'RELANCE_FERME', status: 'ENVOYE',
        subject: 's', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: '2026-10-16', sentAt: new Date('2026-10-16T08:00:00Z'),
      },
    });
    expect((await proposePlan(invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport)).ok).toBe(true);
    const plan = await prisma.paymentPlan.findFirstOrThrow();
    expect(plan.total).toBe(90000);
    expect(plan.chargesLeftOut).toBeGreaterThan(4000);
    expect(toBoss()[0].text).toContain("ne font pas partie de l'échéancier");
  });

  it('sans relance ferme : rien à signaler', async () => {
    const { invoice } = await setup();
    await proposePlan(invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport);
    expect((await prisma.paymentPlan.findFirstOrThrow()).chargesLeftOut).toBe(0);
    expect(toBoss()[0].text).not.toContain("ne font pas partie");
  });
});
