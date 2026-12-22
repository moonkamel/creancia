import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { proposePlan, startCheckout } from '@/server/debtor/actions';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import type { PaymentGateway } from '@/server/payments/gateway';
import { holdForSepa, recordStripePayment, releaseSepaHold, syncStripe } from '@/server/payments/record';
import { setPaused } from '@/server/reminders/decisions';
import { runReminderTick } from '@/server/reminders/engine';
import { blockFor, loadInvoiceState } from '@/server/reminders/state';
import { addPayment } from '@/server/repos/invoices';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { createOrg, resetDb } from '../helpers/db';

const BOSS = 'marie@atelier.fr';
const CLIENT = 'compta@dupont.fr';
let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: `id-${sent.length}` }; } };
let pending: { sessionId: string; invoiceId: string | null }[];
let paidSessions: Awaited<ReturnType<PaymentGateway['listPaidSessions']>>;
const gateway: PaymentGateway = {
  async createAccount() { return ''; }, async onboardingLink() { return ''; }, async chargesEnabled() { return true; },
  async createCheckout() { return { url: 'https://checkout.example', sessionId: 'cs_new' }; },
  async listPaidSessions() { return paidSessions; },
  async listPendingDebits() { return pending; },
};
const paid = (invoiceId: string, sessionId = 'cs_1', amount = 30000) => ({
  sessionId, amount, currency: 'eur', paidAt: new Date('2026-11-30T10:00:00Z'), invoiceId, installmentId: null,
});

async function setup() {
  await prisma.referenceRate.createMany({ data: [{ start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 }] });
  const org = await createOrg();
  await prisma.organisation.update({
    where: { id: org.id },
    data: { iban: 'FR7630006000011234567890189', stripeAccountId: 'acct_1', stripeChargesEnabled: true, planMaxInstallments: 3 },
  });
  await prisma.user.create({ data: { email: BOSS, organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  await ensureScenario(org.id);
  await setActivation(org.id, true);
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Dupont BTP', commercant: 'OUI', email: CLIENT } });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1001', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 90000 },
  });
  return { org, invoice };
}
const block = async (id: string) => blockFor((await loadInvoiceState(id))!);
const tick = (today: string) => runReminderTick({ today, now: new Date(`${today}T09:00:00+01:00`), transport, draft: null, gateway });

beforeEach(async () => {
  await resetDb();
  sent = [];
  pending = [];
  paidSessions = [];
});

describe('prélèvement SEPA en cours', () => {
  it('ne rompt pas l’échéancier dont il règle la mensualité', async () => {
    const { invoice } = await setup();
    await proposePlan(invoice.id, { count: 3, firstDate: '2026-11-20' }, '2026-11-15', transport);
    await holdForSepa('acct_1', 'cs_1', invoice.id);
    pending = [{ sessionId: 'cs_1', invoiceId: invoice.id }];
    expect((await tick('2026-11-28')).plansBroken).toBe(0);
    paidSessions = [paid(invoice.id)];
    pending = [];
    expect((await tick('2026-12-01')).plansBroken).toBe(0);
    expect((await prisma.paymentPlan.findFirstOrThrow()).status).toBe('ACCEPTE');
  });

  it('refusé : la pause du dirigeant reste, et il est prévenu une seule fois', async () => {
    const { org, invoice } = await setup();
    await setPaused(org.id, invoice.id, true, BOSS);
    await holdForSepa('acct_1', 'cs_1', invoice.id);
    expect(await block(invoice.id)).toBe('PRELEVEMENT_EN_COURS');
    await releaseSepaHold('acct_1', 'cs_1', invoice.id, transport);
    await releaseSepaHold('acct_1', 'cs_1', invoice.id, transport);
    expect(await block(invoice.id)).toBe('PAUSE');
    expect(sent.filter((m) => m.to === BOSS)).toHaveLength(1);
    expect(sent[0].subject).toContain('Prélèvement non abouti');
  });

  it('refusé après un paiement partiel : les relances attendent toujours le dirigeant', async () => {
    const { invoice } = await setup();
    await addPayment(invoice.id, { date: '2026-11-10', amount: 30000 }, 'MANUEL');
    await holdForSepa('acct_1', 'cs_1', invoice.id);
    await releaseSepaHold('acct_1', 'cs_1', invoice.id, transport);
    expect(await block(invoice.id)).toBe('PAIEMENT_RECU');
  });

  it('confirmé : la pause posée par le dirigeant n’est pas levée', async () => {
    const { org, invoice } = await setup();
    await setPaused(org.id, invoice.id, true, BOSS);
    await holdForSepa('acct_1', 'cs_1', invoice.id);
    await recordStripePayment('acct_1', paid(invoice.id), transport);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).remindersPaused).toBe(true);
    expect(await prisma.sepaHold.count()).toBe(0);
  });

  it('« Reprendre les relances » ne relance pas un client dont le prélèvement est en cours', async () => {
    const { org, invoice } = await setup();
    await holdForSepa('acct_1', 'cs_1', invoice.id);
    await setPaused(org.id, invoice.id, false, BOSS);
    expect(await block(invoice.id)).toBe('PRELEVEMENT_EN_COURS');
  });

  it('webhook perdu : la synchronisation suspend les relances, puis les libère si le prélèvement n’aboutit pas', async () => {
    const { invoice } = await setup();
    pending = [{ sessionId: 'cs_1', invoiceId: invoice.id }];
    const report = await tick('2026-11-16');
    expect(report.planned + report.sent).toBe(0);
    expect(await block(invoice.id)).toBe('PRELEVEMENT_EN_COURS');
    pending = [];
    await syncStripe(gateway, new Date(Date.now() + 3_600_000), transport);
    expect(await block(invoice.id)).toBeNull();
    expect(sent.filter((m) => m.subject.includes('Prélèvement non abouti'))).toHaveLength(1);
  });

  it('« en cours » reçu après le succès : ignoré', async () => {
    const { invoice } = await setup();
    await recordStripePayment('acct_1', paid(invoice.id), transport);
    await holdForSepa('acct_1', 'cs_1', invoice.id);
    expect(await prisma.sepaHold.count()).toBe(0);
  });

  it('le client ne peut pas payer une seconde fois', async () => {
    const { invoice } = await setup();
    await holdForSepa('acct_1', 'cs_1', invoice.id);
    expect(await startCheckout(invoice.id, gateway, 'http://x', '2026-11-16')).toMatchObject({ ok: false, error: expect.stringContaining('en cours') });
  });
});
