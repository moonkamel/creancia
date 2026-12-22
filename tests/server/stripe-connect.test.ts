import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { connectStripe, refreshStripeStatus } from '@/server/payments/connect';
import type { PaymentGateway } from '@/server/payments/gateway';
import { createOrg, resetDb } from '../helpers/db';

let created: number;
let enabled: boolean;
const gateway: PaymentGateway = {
  async createAccount() { created++; return `acct_${created}`; },
  async onboardingLink(accountId, returnUrl) { return `https://connect.example/${accountId}?back=${encodeURIComponent(returnUrl)}`; },
  async chargesEnabled() { return enabled; },
  async createCheckout() { throw new Error('inutile'); },
  async listPaidSessions() { return []; },
  async listPendingDebits() { return []; },
};

beforeEach(async () => {
  await resetDb();
  created = 0;
  enabled = false;
});

describe('connexion Stripe', () => {
  it("crée le compte une seule fois et renvoie le lien d'intégration", async () => {
    const org = await createOrg();
    const url = await connectStripe(org.id, 'marie@atelier.fr', gateway, 'https://app.example');
    expect(url).toBe(`https://connect.example/acct_1?back=${encodeURIComponent('https://app.example/reglages?stripe=retour')}`);
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } })).stripeAccountId).toBe('acct_1');
    await connectStripe(org.id, 'marie@atelier.fr', gateway, 'https://app.example');
    expect(created).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: 'stripe.compte_cree' } })).toBe(1);
  });

  it('relit les paiements autorisés au retour', async () => {
    const org = await createOrg();
    expect(await refreshStripeStatus(org.id, gateway)).toBe(false);
    await connectStripe(org.id, 'marie@atelier.fr', gateway, 'https://app.example');
    enabled = true;
    expect(await refreshStripeStatus(org.id, gateway)).toBe(true);
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } })).stripeChargesEnabled).toBe(true);
  });
});
