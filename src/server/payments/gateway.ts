import type { Cents } from '@/domain/types';

/** Session Checkout payée, telle que Stripe la décrit. */
export interface PaidSession {
  sessionId: string;
  amount: Cents;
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

/** Passerelle de production ; branchée sur le SDK Stripe à la tâche 7. */
export function getGateway(): PaymentGateway | null {
  return null;
}
