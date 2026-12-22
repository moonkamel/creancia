import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Stripe from 'stripe';
import { POST } from '@/app/api/stripe/webhook/route';
import { prisma } from '@/server/db';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { recordStripePayment, syncStripe } from '@/server/payments/record';
import { blockFor, loadInvoiceState } from '@/server/reminders/state';
import { runReminderTick } from '@/server/reminders/engine';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { createOrg, resetDb } from '../helpers/db';

const SECRET = 'whsec_test_creancia';
const BOSS_EMAIL = 'marie@atelier.fr';
let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: `id-${sent.length}` }; } };
const stripe = new Stripe('sk_test_verification_seulement');

async function setup() {
  await prisma.referenceRate.createMany({ data: [{ start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 }] });
  const org = await createOrg();
  await prisma.organisation.update({ where: { id: org.id }, data: { iban: 'FR7630006000011234567890189', stripeAccountId: 'acct_1', stripeChargesEnabled: true } });
  await prisma.user.create({ data: { email: BOSS_EMAIL, organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  const scenario = await ensureScenario(org.id);
  await setActivation(org.id, true);
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Dupont BTP', commercant: 'OUI', email: 'compta@dupont.fr' } });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1001', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 90000 },
  });
  const pending = await prisma.message.create({
    data: {
      organisationId: org.id, invoiceId: invoice.id, stepId: scenario.steps.find((s) => s.kind === 'RELANCE')!.id, kind: 'RELANCE',
      status: 'PLANIFIE', subject: 's', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: '2026-11-16',
    },
  });
  return { org, invoice, pending };
}

const paid = (invoiceId: string | null, sessionId = 'cs_1', amount = 30000, currency = 'eur') => ({
  sessionId, amount, currency, paidAt: new Date('2026-11-15T10:00:00Z'), invoiceId, installmentId: null,
});

beforeEach(async () => {
  await resetDb();
  sent = [];
});

describe('recordStripePayment', () => {
  it("un paiement rejoué n'est compté qu'une fois", async () => {
    const { invoice, pending } = await setup();
    expect(await recordStripePayment('acct_1', paid(invoice.id), transport)).toBe('CREE');
    expect(await recordStripePayment('acct_1', paid(invoice.id), transport)).toBe('DEJA_VU');
    const payments = await prisma.payment.findMany();
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ source: 'STRIPE', externalId: 'cs_1', date: '2026-11-15', amount: 30000 });
    const msg = await prisma.message.findUniqueOrThrow({ where: { id: pending.id } });
    expect(msg.status).toBe('ANNULE');
    expect(msg.cancelReason).toBe('Paiement reçu : relances arrêtées');
    expect(sent.filter((m) => m.to === BOSS_EMAIL)).toHaveLength(1);
    expect(sent[0].subject).toBe('Paiement reçu : 300,00 € pour la facture F-1001');
    expect(await prisma.auditEvent.count({ where: { action: 'stripe.paiement' } })).toBe(1);
    sent = [];
    const r = await runReminderTick({ today: '2026-11-16', now: new Date('2026-11-16T09:00:00+01:00'), transport, draft: null });
    expect(r.sent + r.planned).toBe(0);
    expect(sent.filter((m) => m.to === 'compta@dupont.fr')).toHaveLength(0);
  });

  it('paiement dans une autre devise que l’euro : ignoré et journalisé', async () => {
    const { invoice } = await setup();
    expect(await recordStripePayment('acct_1', paid(invoice.id, 'cs_usd', 30000, 'usd'), transport)).toBe('IGNORE');
    expect(await prisma.payment.count()).toBe(0);
    expect(await prisma.auditEvent.count({ where: { action: 'stripe.paiement_ignore' } })).toBe(1);
  });

  it("métadonnées d'une autre entreprise ignorées", async () => {
    const { invoice } = await setup();
    const other = await createOrg({ siren: '552100554' });
    await prisma.organisation.update({ where: { id: other.id }, data: { stripeAccountId: 'acct_2' } });
    expect(await recordStripePayment('acct_2', paid(invoice.id), transport)).toBe('IGNORE');
    expect(await recordStripePayment('acct_inconnu', paid(invoice.id), transport)).toBe('IGNORE');
    expect(await recordStripePayment('acct_1', paid(null), transport)).toBe('IGNORE');
    expect(await prisma.payment.count()).toBe(0);
    expect(await prisma.auditEvent.count({ where: { action: 'stripe.paiement_ignore' } })).toBe(1); // une vente hors Créancia (sans facture) n'est pas journalisée
    expect(sent).toHaveLength(0);
  });
});

describe('syncStripe', () => {
  it('webhook puis synchronisation : un seul paiement', async () => {
    const { invoice } = await setup();
    await recordStripePayment('acct_1', paid(invoice.id, 'cs_double'), transport);
    const since: Date[] = [];
    const gateway = {
      async createAccount() { return ''; }, async onboardingLink() { return ''; }, async chargesEnabled() { return true; },
      async createCheckout() { return { url: '', sessionId: '' }; },
      async listPendingDebits() { return []; },
      async listPaidSessions(_: string, s: Date) { since.push(s); return [paid(invoice.id, 'cs_double')]; },
    };
    const now = new Date('2026-11-16T08:00:00Z');
    expect(await syncStripe(gateway, now, transport)).toEqual({ synced: 1, failed: 0 });
    expect(await prisma.payment.count()).toBe(1);
    expect(since[0]).toEqual(new Date('2026-10-26T08:00:00Z')); // 21 jours : couvre la confirmation tardive d'un prélèvement SEPA
  });
});

describe('POST /api/stripe/webhook', () => {
  const saved = { ...process.env };
  beforeAll(() => { process.env.STRIPE_WEBHOOK_SECRET = SECRET; });
  afterAll(() => { process.env = saved; });

  const event = (type: string, object: Record<string, unknown>, account = 'acct_1') =>
    JSON.stringify({ id: `evt_${Math.random().toString(36).slice(2)}`, object: 'event', type, account, api_version: '2026-12-16.endive', created: 1_790_000_000, data: { object }, livemode: false, pending_webhooks: 0, request: null });
  const post = (payload: string, signature = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET })) =>
    POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': signature } }));
  const session = (invoiceId: string, payment_status: string, id = 'cs_web') => ({
    id, object: 'checkout.session', amount_total: 90000, currency: 'eur', created: 1_790_000_000, status: 'complete', payment_status, metadata: { invoiceId, installmentId: '' },
  });

  it('événement signé : 200 et paiement créé', async () => {
    const { invoice } = await setup();
    const res = await post(event('checkout.session.completed', session(invoice.id, 'paid')));
    expect(res.status).toBe(200);
    expect(await prisma.payment.findFirst({ where: { externalId: 'cs_web' } })).toMatchObject({ amount: 90000, source: 'STRIPE' });
  });

  it('signature fausse : 400, rien écrit', async () => {
    const { invoice } = await setup();
    const payload = event('checkout.session.completed', session(invoice.id, 'paid'));
    const res = await post(payload, stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_autre' }));
    expect(res.status).toBe(400);
    expect(await prisma.payment.count()).toBe(0);
  });

  it('account.updated : paiements autorisés mis à jour', async () => {
    const { org } = await setup();
    const res = await post(event('account.updated', { id: 'acct_1', object: 'account', charges_enabled: false }));
    expect(res.status).toBe(200);
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } })).stripeChargesEnabled).toBe(false);
  });

  it('prélèvement SEPA : relances suspendues pendant le traitement, paiement à la confirmation', async () => {
    const { invoice, pending } = await setup();
    expect((await post(event('checkout.session.completed', session(invoice.id, 'unpaid')))).status).toBe(200);
    expect(await prisma.payment.count()).toBe(0);
    expect(blockFor((await loadInvoiceState(invoice.id))!)).toBe('PRELEVEMENT_EN_COURS');
    expect((await prisma.message.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('ANNULE');
    expect((await post(event('checkout.session.async_payment_succeeded', session(invoice.id, 'paid')))).status).toBe(200);
    expect(await prisma.payment.count()).toBe(1);
    expect(await prisma.sepaHold.count()).toBe(0);
  });

  it('prélèvement SEPA refusé : les relances reprennent', async () => {
    const { invoice } = await setup();
    await post(event('checkout.session.completed', session(invoice.id, 'unpaid')));
    expect((await post(event('checkout.session.async_payment_failed', session(invoice.id, 'unpaid')))).status).toBe(200);
    expect(blockFor((await loadInvoiceState(invoice.id))!)).toBeNull();
    expect(await prisma.auditEvent.count({ where: { action: 'stripe.prelevement_echoue' } })).toBe(1);
  });

  it('autre événement : 200 sans effet ; sans secret configuré : 503', async () => {
    await setup();
    expect((await post(event('customer.created', { id: 'cus_1', object: 'customer' }))).status).toBe(200);
    delete process.env.STRIPE_WEBHOOK_SECRET;
    expect((await post(event('customer.created', { id: 'cus_1', object: 'customer' }))).status).toBe(503);
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  });
});
