import Stripe from 'stripe';
import { prisma } from '@/server/db';
import { holdForSepa, recordStripePayment, releaseSepaHold } from '@/server/payments/record';

export const dynamic = 'force-dynamic';

function sessionOf(event: Stripe.Event) {
  const s = event.data.object as Stripe.Checkout.Session;
  return {
    sessionId: s.id,
    amount: s.amount_total ?? 0,
    currency: s.currency ?? '',
    paidAt: new Date(event.created * 1000),
    invoiceId: s.metadata?.invoiceId || null,
    installmentId: s.metadata?.installmentId || null,
  };
}

/** Webhook Stripe Connect : paiements des clients et état des comptes des entreprises. */
export async function POST(req: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response('Webhook Stripe non configuré.', { status: 503 });
  const body = await req.text();
  const signature = req.headers.get('stripe-signature') ?? '';
  let event: Stripe.Event;
  try {
    // La vérification de signature n'appelle pas l'API : une clé factice suffit si aucune n'est configurée.
    event = new Stripe(process.env.STRIPE_SECRET_KEY ?? 'sk_test_verification_seulement').webhooks.constructEvent(body, signature, secret);
  } catch {
    return new Response('Signature invalide.', { status: 400 });
  }
  const account = event.account;
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const s = event.data.object as Stripe.Checkout.Session;
      if (!account) break;
      if (s.payment_status === 'paid') await recordStripePayment(account, sessionOf(event));
      else if (event.type === 'checkout.session.completed') await holdForSepa(account, s.id, s.metadata?.invoiceId || null);
      break;
    }
    case 'checkout.session.async_payment_failed': {
      const s = event.data.object as Stripe.Checkout.Session;
      if (account) await releaseSepaHold(account, s.id, s.metadata?.invoiceId || null);
      break;
    }
    case 'account.updated': {
      const a = event.data.object as Stripe.Account;
      await prisma.organisation.updateMany({ where: { stripeAccountId: a.id }, data: { stripeChargesEnabled: a.charges_enabled === true } });
      break;
    }
    default:
      break;
  }
  return new Response('ok', { status: 200 });
}
