import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import type { PaymentGateway } from './gateway';

/** Crée (une seule fois) le compte Stripe Connect de l'entreprise et renvoie le lien pour le compléter chez Stripe. */
export async function connectStripe(orgId: string, email: string, gateway: PaymentGateway, appUrl: string): Promise<string> {
  const org = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
  let accountId = org.stripeAccountId;
  if (!accountId) {
    accountId = await gateway.createAccount({ email, name: org.name });
    const { count } = await prisma.organisation.updateMany({ where: { id: orgId, stripeAccountId: null }, data: { stripeAccountId: accountId } });
    if (count === 0) accountId = (await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } })).stripeAccountId!;
    else await recordAudit(orgId, email, 'stripe.compte_cree', { compte: accountId });
  }
  const base = appUrl.replace(/\/$/, '');
  return gateway.onboardingLink(accountId, `${base}/reglages?stripe=retour`, `${base}/reglages?stripe=relancer`);
}

/** Relit chez Stripe si l'entreprise peut encaisser ; enregistre la réponse. */
export async function refreshStripeStatus(orgId: string, gateway: PaymentGateway): Promise<boolean> {
  const org = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
  if (!org.stripeAccountId) return false;
  const enabled = await gateway.chargesEnabled(org.stripeAccountId);
  if (enabled !== org.stripeChargesEnabled) {
    await prisma.organisation.update({ where: { id: orgId }, data: { stripeChargesEnabled: enabled } });
  }
  return enabled;
}
