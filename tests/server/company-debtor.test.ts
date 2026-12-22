import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { proposePlan, reportDispute } from '@/server/debtor/actions';
import { checkPlans, decidePlan, resolveDispute } from '@/server/debtor/company';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { runReminderTick } from '@/server/reminders/engine';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { createOrg, resetDb } from '../helpers/db';

const CLIENT_EMAIL = 'compta@dupont.fr';
const BOSS_EMAIL = 'marie@atelier.fr';
const TODAY = '2026-11-15';
let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: `id-${sent.length}` }; } };
const toBoss = () => sent.filter((m) => m.to === BOSS_EMAIL);
const toClient = () => sent.filter((m) => m.to === CLIENT_EMAIL);

async function setup(planMax = 3) {
  await prisma.referenceRate.createMany({
    data: [
      { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 },
      { start: '2027-01-01', bceRefiPct: 2.4, legalRateProPct: 3 },
    ],
  });
  const org = await createOrg();
  await prisma.organisation.update({ where: { id: org.id }, data: { iban: 'FR7630006000011234567890189', planMaxInstallments: planMax } });
  await prisma.user.create({ data: { email: BOSS_EMAIL, organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  await ensureScenario(org.id);
  await setActivation(org.id, true);
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Dupont BTP', commercant: 'OUI', email: CLIENT_EMAIL } });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1001', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 90000 },
  });
  return { org, invoice };
}

const tick = (today: string) => runReminderTick({ today, now: new Date(`${today}T09:00:00+01:00`), transport, draft: null });
const pendingMessages = (invoiceId: string) =>
  prisma.message.count({ where: { invoiceId, status: { in: ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] } } });

beforeEach(async () => {
  await resetDb();
  sent = [];
});

describe("décision de l'entreprise sur un échéancier", () => {
  async function pendingPlan() {
    const s = await setup(0);
    expect(await proposePlan(s.invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport)).toMatchObject({ ok: true });
    const plan = await prisma.paymentPlan.findFirstOrThrow({ where: { invoiceId: s.invoice.id } });
    expect(plan.status).toBe('EN_ATTENTE');
    sent = [];
    return { ...s, plan };
  }

  it('accepter : statut ACCEPTE, calendrier envoyé au client', async () => {
    const { org, plan } = await pendingPlan();
    expect(await decidePlan(org.id, plan.id, 'accept', BOSS_EMAIL, transport, TODAY)).toEqual({ ok: true });
    const after = await prisma.paymentPlan.findUniqueOrThrow({ where: { id: plan.id } });
    expect(after.status).toBe('ACCEPTE');
    expect(after.decidedBy).toBe(BOSS_EMAIL);
    expect(toClient()).toHaveLength(1);
    expect(toClient()[0].text).toContain('20/12/2026');
  });

  it('refuser : statut REFUSE, client prévenu, les relances reprennent au passage suivant', async () => {
    const { org, invoice, plan } = await pendingPlan();
    await tick(TODAY);
    expect(await pendingMessages(invoice.id)).toBe(0);
    expect(await decidePlan(org.id, plan.id, 'refuse', BOSS_EMAIL, transport)).toEqual({ ok: true });
    expect((await prisma.paymentPlan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe('REFUSE');
    expect(toClient()[0].text).toContain('recontactera');
    await tick(TODAY);
    expect(await pendingMessages(invoice.id)).toBe(1);
  });

  it('une seconde décision est refusée', async () => {
    const { org, plan } = await pendingPlan();
    await decidePlan(org.id, plan.id, 'accept', BOSS_EMAIL, transport, TODAY);
    sent = [];
    expect(await decidePlan(org.id, plan.id, 'refuse', BOSS_EMAIL, transport)).toMatchObject({ ok: false });
    expect((await prisma.paymentPlan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe('ACCEPTE');
    expect(sent).toHaveLength(0);
  });

  it('accepter un échéancier dont la première date est déjà dépassée : refusé', async () => {
    const { org, plan } = await pendingPlan();
    expect(await decidePlan(org.id, plan.id, 'accept', BOSS_EMAIL, transport, '2026-11-26')).toMatchObject({ ok: false });
    expect((await prisma.paymentPlan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe('EN_ATTENTE');
    expect(await decidePlan(org.id, plan.id, 'refuse', BOSS_EMAIL, transport, '2026-11-26')).toEqual({ ok: true });
  });

  it('accepter un échéancier sur une facture réglée entre-temps : refusé', async () => {
    const { org, invoice, plan } = await pendingPlan();
    await prisma.payment.create({ data: { invoiceId: invoice.id, date: TODAY, amount: 90000, source: 'MANUEL' } });
    expect(await decidePlan(org.id, plan.id, 'accept', BOSS_EMAIL, transport, TODAY)).toMatchObject({ ok: false });
  });

  it("une autre entreprise ne peut pas décider", async () => {
    const { plan } = await pendingPlan();
    const other = await createOrg({ siren: '552100554' });
    expect(await decidePlan(other.id, plan.id, 'accept', 'x@y.fr', transport)).toMatchObject({ ok: false });
    expect((await prisma.paymentPlan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe('EN_ATTENTE');
  });
});

describe('litige résolu', () => {
  it('RESOLU, facture non contestée, relance planifiée au passage suivant', async () => {
    const { org, invoice } = await setup();
    await reportDispute(invoice.id, { reason: 'NON_CONFORME', comment: '', files: [] }, TODAY, transport);
    await tick(TODAY);
    expect(await pendingMessages(invoice.id)).toBe(0);
    const dispute = await prisma.dispute.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    expect(await resolveDispute(org.id, dispute.id, BOSS_EMAIL)).toEqual({ ok: true });
    const after = await prisma.dispute.findUniqueOrThrow({ where: { id: dispute.id } });
    expect(after.status).toBe('RESOLU');
    expect(after.resolvedBy).toBe(BOSS_EMAIL);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).contested).toBe(false);
    expect(await prisma.auditEvent.count({ where: { action: 'litige.resolu' } })).toBe(1);
    await tick(TODAY);
    expect(await pendingMessages(invoice.id)).toBe(1);
  });

  it("refusé pour une autre entreprise ou un litige déjà résolu", async () => {
    const { org, invoice } = await setup();
    await reportDispute(invoice.id, { reason: 'NON_CONFORME', comment: '', files: [] }, TODAY, transport);
    const dispute = await prisma.dispute.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    const other = await createOrg({ siren: '552100554' });
    expect(await resolveDispute(other.id, dispute.id, 'x@y.fr')).toMatchObject({ ok: false });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).contested).toBe(true);
    await resolveDispute(org.id, dispute.id, BOSS_EMAIL);
    expect(await resolveDispute(org.id, dispute.id, BOSS_EMAIL)).toMatchObject({ ok: false });
  });
});

describe('suivi des échéanciers', () => {
  async function acceptedPlan() {
    const s = await setup();
    await proposePlan(s.invoice.id, { count: 3, firstDate: '2026-11-20' }, TODAY, transport);
    sent = [];
    return s;
  }

  it('mensualité impayée 6 jours après sa date : ROMPU, dirigeant prévenu, relances reprises', async () => {
    const { invoice } = await acceptedPlan();
    expect(await checkPlans('2026-11-25', transport)).toBe(0);
    expect(await checkPlans('2026-11-26', transport)).toBe(1);
    const plan = await prisma.paymentPlan.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    expect(plan.status).toBe('ROMPU');
    expect(toBoss()).toHaveLength(1);
    expect(toBoss()[0].subject).toContain('Échéancier non respecté');
    expect(await checkPlans('2026-11-27', transport)).toBe(0);
    expect(toBoss()).toHaveLength(1);
    await tick('2026-11-27');
    expect(await pendingMessages(invoice.id)).toBe(1);
  });

  it('facture contestée pendant l’échéancier : pas de rupture tant que le litige est ouvert', async () => {
    const { invoice } = await acceptedPlan();
    await prisma.invoice.update({ where: { id: invoice.id }, data: { contested: true } });
    expect(await checkPlans('2026-11-26', transport)).toBe(0);
    expect((await prisma.paymentPlan.findFirstOrThrow({ where: { invoiceId: invoice.id } })).status).toBe('ACCEPTE');
    expect(toBoss()).toHaveLength(0);
  });

  it('virement à confirmer ou banque pas relue : pas de rupture', async () => {
    const { org, invoice } = await acceptedPlan();
    const tx = await prisma.bankTransaction.create({ data: { organisationId: org.id, externalId: 't', date: '2026-11-20', amount: 30000, label: 'VIR', status: 'A_CONFIRMER', candidates: { connect: { id: invoice.id } } } });
    expect(await checkPlans('2026-11-26', transport)).toBe(0);
    await prisma.bankTransaction.delete({ where: { id: tx.id } });
    expect(await checkPlans('2026-11-26', transport, new Map([[org.id, ['BANQUE']]]))).toBe(0);
    expect(await checkPlans('2026-11-26', transport)).toBe(1);
  });

  it("un paiement partiel pendant l'échéancier n'empêche pas la reprise après rupture", async () => {
    const { invoice } = await acceptedPlan();
    await prisma.payment.create({ data: { invoiceId: invoice.id, date: '2026-11-20', amount: 30000, source: 'MANUEL' } });
    expect(await checkPlans('2026-12-26', transport)).toBe(1);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).remindersResumedPaid).toBe(30000);
    const report = await tick('2026-12-27');
    expect(report.plansBroken).toBe(0);
    expect(await pendingMessages(invoice.id)).toBe(1);
  });

  it('mensualités payées à temps : EN_COURS puis TERMINE', async () => {
    const { invoice } = await acceptedPlan();
    await prisma.payment.create({ data: { invoiceId: invoice.id, date: '2026-11-20', amount: 30000, source: 'MANUEL' } });
    expect(await checkPlans('2026-12-01', transport)).toBe(0);
    expect((await prisma.paymentPlan.findFirstOrThrow({ where: { invoiceId: invoice.id } })).status).toBe('ACCEPTE');
    await prisma.payment.create({ data: { invoiceId: invoice.id, date: '2026-12-20', amount: 60000, source: 'MANUEL' } });
    await checkPlans('2026-12-21', transport);
    expect((await prisma.paymentPlan.findFirstOrThrow({ where: { invoiceId: invoice.id } })).status).toBe('TERMINE');
    expect(toBoss()).toHaveLength(0);
  });

  it('le passage du pilote contrôle les échéanciers avant de planifier', async () => {
    const { invoice } = await acceptedPlan();
    const report = await tick('2026-11-26');
    expect(report.plansBroken).toBe(1);
    expect(await pendingMessages(invoice.id)).toBe(1);
  });
});
