import { afterEach, describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { getGateway, stripeGateway } from '@/server/payments/gateway';

type Call = { method: string; params: Record<string, unknown>; options?: Record<string, unknown> };

function fakeStripe(pages: Array<{ data: unknown[]; has_more: boolean }> = []) {
  const calls: Call[] = [];
  let page = 0;
  const client = {
    accounts: {
      async create(params: Record<string, unknown>) { calls.push({ method: 'accounts.create', params }); return { id: 'acct_new' }; },
      async retrieve(id: string) { calls.push({ method: 'accounts.retrieve', params: { id } }); return { id, charges_enabled: true }; },
    },
    accountLinks: {
      async create(params: Record<string, unknown>) { calls.push({ method: 'accountLinks.create', params }); return { url: 'https://connect.stripe.com/x' }; },
    },
    checkout: {
      sessions: {
        async create(params: Record<string, unknown>, options: Record<string, unknown>) {
          calls.push({ method: 'checkout.sessions.create', params, options });
          return { id: 'cs_1', url: 'https://checkout.stripe.com/c/cs_1' };
        },
        async list(params: Record<string, unknown>, options: Record<string, unknown>) {
          calls.push({ method: 'checkout.sessions.list', params, options });
          return pages[page++] ?? { data: [], has_more: false };
        },
      },
    },
  };
  return { stripe: client as unknown as Stripe, calls };
}

const session = (id: string, paid: boolean, created: number, meta: Record<string, string> = { invoiceId: 'inv_1', installmentId: '' }) => ({
  id, amount_total: 30000, currency: 'eur', created, status: 'complete', payment_status: paid ? 'paid' : 'unpaid', metadata: meta,
});

describe('stripeGateway', () => {
  it('createCheckout : montant en euros, carte et prélèvement SEPA, métadonnées, compte connecté', async () => {
    const { stripe, calls } = fakeStripe();
    const r = await stripeGateway(stripe).createCheckout('acct_1', {
      amount: 30000, description: 'Facture F-1001 — Atelier Vert', invoiceId: 'inv_1', installmentId: null,
      successUrl: 'https://app/d/t?paiement=merci', cancelUrl: 'https://app/d/t', customerEmail: 'compta@dupont.fr',
    });
    expect(r).toEqual({ url: 'https://checkout.stripe.com/c/cs_1', sessionId: 'cs_1' });
    const c = calls[0];
    expect(c.method).toBe('checkout.sessions.create');
    expect(c.options).toEqual({ stripeContext: 'acct_1' });
    expect(c.params).toMatchObject({
      mode: 'payment',
      allowed_payment_method_types: ['card', 'sepa_debit'],
      line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: 30000, product_data: { name: 'Facture F-1001 — Atelier Vert' } } }],
      client_reference_id: 'inv_1',
      metadata: { invoiceId: 'inv_1', installmentId: '' },
      payment_intent_data: { metadata: { invoiceId: 'inv_1' } },
      customer_email: 'compta@dupont.fr',
      success_url: 'https://app/d/t?paiement=merci',
      cancel_url: 'https://app/d/t',
    });
  });

  it('listPaidSessions : parcourt toutes les pages et écarte les sessions non payées', async () => {
    const { stripe, calls } = fakeStripe([
      { data: [session('cs_a', true, 1_790_000_000), session('cs_b', false, 1_790_000_100)], has_more: true },
      { data: [session('cs_c', true, 1_790_000_200, { invoiceId: 'inv_2', installmentId: 'ins_1' }), { ...session('cs_d', true, 1), metadata: null }], has_more: false },
    ]);
    const since = new Date('2026-09-01T00:00:00Z');
    const r = await stripeGateway(stripe).listPaidSessions('acct_1', since);
    expect(r).toEqual([
      { sessionId: 'cs_a', amount: 30000, currency: 'eur', paidAt: new Date(1_790_000_000_000), invoiceId: 'inv_1', installmentId: null },
      { sessionId: 'cs_c', amount: 30000, currency: 'eur', paidAt: new Date(1_790_000_200_000), invoiceId: 'inv_2', installmentId: 'ins_1' },
      { sessionId: 'cs_d', amount: 30000, currency: 'eur', paidAt: new Date(1000), invoiceId: null, installmentId: null },
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[0].params).toMatchObject({ created: { gte: Math.floor(since.getTime() / 1000) }, status: 'complete', limit: 100 });
    expect(calls[0].options).toEqual({ stripeContext: 'acct_1' });
    expect(calls[1].params).toMatchObject({ starting_after: 'cs_b' });
  });

  it('listPendingDebits : garde les prélèvements en traitement, écarte les payés et les refusés', async () => {
    const { stripe, calls } = fakeStripe([{
      data: [
        { ...session('cs_ok', true, 1), payment_intent: { status: 'succeeded' } },
        { ...session('cs_wait', false, 2), payment_intent: { status: 'processing' } },
        { ...session('cs_ko', false, 3), payment_intent: { status: 'requires_payment_method' } },
      ],
      has_more: false,
    }]);
    expect(await stripeGateway(stripe).listPendingDebits('acct_1', new Date(0))).toEqual([{ sessionId: 'cs_wait', invoiceId: 'inv_1' }]);
    expect(calls[0].params).toMatchObject({ expand: ['data.payment_intent'] });
  });

  it("createAccount : compte Connect français dont l'entreprise paie les frais", async () => {
    const { stripe, calls } = fakeStripe();
    expect(await stripeGateway(stripe).createAccount({ email: 'marie@atelier.fr', name: 'Atelier Vert' })).toBe('acct_new');
    expect(calls[0].params).toEqual({
      country: 'FR', email: 'marie@atelier.fr', business_profile: { name: 'Atelier Vert' },
      controller: { stripe_dashboard: { type: 'full' }, fees: { payer: 'account' }, losses: { payments: 'stripe' }, requirement_collection: 'stripe' },
    });
  });

  it("onboardingLink et chargesEnabled", async () => {
    const { stripe, calls } = fakeStripe();
    const g = stripeGateway(stripe);
    expect(await g.onboardingLink('acct_1', 'https://app/reglages?stripe=retour', 'https://app/reglages?stripe=relancer')).toBe('https://connect.stripe.com/x');
    expect(calls[0].params).toEqual({ account: 'acct_1', type: 'account_onboarding', return_url: 'https://app/reglages?stripe=retour', refresh_url: 'https://app/reglages?stripe=relancer' });
    expect(await g.chargesEnabled('acct_1')).toBe(true);
  });
});

describe('getGateway', () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  afterEach(() => { process.env.STRIPE_SECRET_KEY = saved; });

  it('sans clé : null', () => {
    delete process.env.STRIPE_SECRET_KEY;
    expect(getGateway()).toBeNull();
  });

  it('avec une clé : une passerelle', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
    expect(getGateway()).not.toBeNull();
  });
});
