import Stripe from 'stripe';
import type { Cents } from '@/domain/types';

/** Session Checkout payée, telle que Stripe la décrit. */
export interface PaidSession {
  sessionId: string;
  amount: Cents;
  /** Code ISO en minuscules, comme Stripe le donne (« eur »). */
  currency: string;
  paidAt: Date;
  invoiceId: string | null;
  installmentId: string | null;
}

export interface CheckoutRequest {
  amount: Cents;
  description: string;
  invoiceId: string;
  installmentId: string | null;
  successUrl: string;
  cancelUrl: string;
  customerEmail: string | null;
}

/** Ce dont Créancia a besoin de Stripe Connect. Injectable : faux en test, SDK en production. */
export interface PaymentGateway {
  createAccount(o: { email: string; name: string }): Promise<string>;
  onboardingLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<string>;
  chargesEnabled(accountId: string): Promise<boolean>;
  createCheckout(accountId: string, c: CheckoutRequest): Promise<{ url: string; sessionId: string }>;
  listPaidSessions(accountId: string, since: Date): Promise<PaidSession[]>;
}

/** Passerelle Stripe Connect : charges directes sur le compte de l'entreprise, sans commission de plateforme. */
export function stripeGateway(stripe: Stripe): PaymentGateway {
  return {
    async createAccount({ email, name }) {
      const account = await stripe.accounts.create({
        country: 'FR',
        email,
        business_profile: { name },
        controller: { stripe_dashboard: { type: 'full' }, fees: { payer: 'account' }, losses: { payments: 'stripe' }, requirement_collection: 'stripe' },
      });
      return account.id;
    },
    async onboardingLink(account, returnUrl, refreshUrl) {
      const link = await stripe.accountLinks.create({ account, type: 'account_onboarding', return_url: returnUrl, refresh_url: refreshUrl });
      return link.url;
    },
    async chargesEnabled(accountId) {
      const account = await stripe.accounts.retrieve(accountId);
      return account.charges_enabled === true;
    },
    async createCheckout(accountId, c) {
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          allowed_payment_method_types: ['card', 'sepa_debit'],
          line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: c.amount, product_data: { name: c.description } } }],
          client_reference_id: c.invoiceId,
          metadata: { invoiceId: c.invoiceId, installmentId: c.installmentId ?? '' },
          payment_intent_data: { metadata: { invoiceId: c.invoiceId } },
          ...(c.customerEmail ? { customer_email: c.customerEmail } : {}),
          success_url: c.successUrl,
          cancel_url: c.cancelUrl,
        },
        { stripeContext: accountId },
      );
      if (!session.url) throw new Error('Stripe n\'a pas renvoyé de lien de paiement.');
      return { url: session.url, sessionId: session.id };
    },
    async listPaidSessions(accountId, since) {
      const paid: PaidSession[] = [];
      let startingAfter: string | undefined;
      for (;;) {
        const page = await stripe.checkout.sessions.list(
          { created: { gte: Math.floor(since.getTime() / 1000) }, status: 'complete', limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) },
          { stripeContext: accountId },
        );
        for (const s of page.data) {
          if (s.payment_status !== 'paid') continue;
          paid.push({
            sessionId: s.id,
            amount: s.amount_total ?? 0,
            currency: s.currency ?? '',
            paidAt: new Date(s.created * 1000),
            invoiceId: s.metadata?.invoiceId || null,
            installmentId: s.metadata?.installmentId || null,
          });
        }
        if (!page.has_more || page.data.length === 0) return paid;
        startingAfter = page.data[page.data.length - 1].id;
      }
    },
  };
}

/** Passerelle de production : absente tant que la clé Stripe n'est pas configurée. */
export function getGateway(): PaymentGateway | null {
  const key = process.env.STRIPE_SECRET_KEY;
  return key ? stripeGateway(new Stripe(key)) : null;
}
