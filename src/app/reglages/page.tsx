import { InboundAddress } from '@/components/InboundAddress';
import { ensureInboundAddress } from '@/server/invoices/inbound';
import { getGateway } from '@/server/payments/gateway';
import { refreshStripeStatus } from '@/server/payments/connect';
import { requireOrganisation } from '@/server/session';
import { listActiveBailiffs } from '@/server/repos/bailiffs';
import { Company } from '@/components/Company';
import { Section } from '@/components/Section';
import { Submit } from '@/components/Submit';
import { chooseBailiffAction, connectStripeAction, renewInboundAddressAction } from './actions';
import { Access, Bank, Invoicing, Letters, Sms } from './Connections';
import { SettingsForm } from './SettingsForm';

export const dynamic = 'force-dynamic';

async function OnlinePayment({ orgId, accountId, enabled, back }: { orgId: string; accountId: string | null; enabled: boolean; back: boolean }) {
  const gateway = getGateway();
  if (!gateway) {
    return <p className="muted">Le paiement en ligne n&apos;est pas disponible sur ce serveur. Vos clients paient par virement.</p>;
  }
  let active = enabled;
  if (accountId && back) {
    try {
      active = await refreshStripeStatus(orgId, gateway);
    } catch {
      /* Stripe injoignable : on garde l'état connu */
    }
  }
  if (active) {
    return (
      <p>
        <strong>Actif.</strong> Vos clients peuvent payer par carte ou prélèvement SEPA depuis leur espace. L&apos;argent arrive
        directement sur votre compte Stripe ; Créancia ne prend aucune commission.
      </p>
    );
  }
  return (
    <form action={connectStripeAction} className="stack">
      <Company id={orgId} />
      <p>
        {accountId
          ? 'Vérification en cours chez Stripe. Si Stripe vous demande encore des informations, reprenez la connexion.'
          : 'Connectez un compte Stripe pour que vos clients puissent payer en ligne. L\u2019argent arrive directement chez vous ; Créancia ne prend aucune commission.'}
      </p>
      <div><Submit>{accountId ? 'Reprendre la connexion à Stripe' : 'Connecter Stripe'}</Submit></div>
    </form>
  );
}

async function BailiffChoice({ orgId, current, saved, unknown }: { orgId: string; current: string | null; saved: boolean; unknown: boolean }) {
  const bailiffs = await listActiveBailiffs();
  if (bailiffs.length === 0) return <p>Aucun commissaire de justice partenaire n&apos;est encore disponible.</p>;
  return (
    <form action={chooseBailiffAction} className="stack" data-testid="commissaire">
      <Company id={orgId} />
      <p>Quand une facture reste impayée, votre dossier lui est transmis, après votre accord.</p>
      <div className="field">
      <label htmlFor="bailiffId">Votre commissaire de justice</label>
      <select id="bailiffId" name="bailiffId" defaultValue={current ?? ''}>
        <option value="">Aucun pour l&apos;instant</option>
        {bailiffs.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name} — {b.office}
          </option>
        ))}
      </select>
      </div>
      <div><Submit>Enregistrer</Submit></div>
      {saved && <p role="status">Commissaire de justice enregistré.</p>}
      {unknown && <p role="alert" className="error">Ce commissaire de justice n&apos;est plus disponible : choisissez-en un autre.</p>}
    </form>
  );
}

export default async function ReglagesPage({ searchParams }: { searchParams: Promise<{ stripe?: string; commissaire?: string; banque?: string }> }) {
  const { organisation: o, user } = await requireOrganisation('decider');
  const { stripe, commissaire, banque } = await searchParams;
  const address = await ensureInboundAddress(o.id);
  return (
    <section className="page">
      <h1>Réglages</h1>
      <SettingsForm
        orgId={o.id}
        values={{
          iban: o.iban ?? '',
          bic: o.bic ?? '',
          signature: o.signature,
          replyToEmail: o.replyToEmail ?? '',
          threshold: (o.approvalThresholdCents / 100).toFixed(2).replace('.', ','),
          tone: o.tone,
          planMaxInstallments: String(o.planMaxInstallments),
        }}
      />
      {address && (
        <Section title="Recevoir vos factures par e‑mail">
          <InboundAddress address={address} />
          <form action={renewInboundAddressAction} className="stack">
            <Company id={o.id} />
            <p className="muted small">Vous recevez des documents indésirables ? Changez d&apos;adresse : l&apos;ancienne cessera aussitôt de fonctionner.</p>
            <div><Submit className="secondary">Changer d&apos;adresse</Submit></div>
          </form>
        </Section>
      )}
      <Section id="facturation" title="Logiciel de facturation"><Invoicing orgId={o.id} /></Section>
      <Section id="banque" title="Compte bancaire"><Bank orgId={o.id} notice={banque} /></Section>
      <Section title="Paiement en ligne">
        <OnlinePayment orgId={o.id} accountId={o.stripeAccountId} enabled={o.stripeChargesEnabled} back={stripe === 'retour'} />
      </Section>
      <Section title="SMS de relance"><Sms org={o} /></Section>
      <Section id="courrier" title="Courrier recommandé"><Letters org={o} /></Section>
      <Section title="Commissaire de justice">
        <BailiffChoice orgId={o.id} current={o.bailiffId} saved={commissaire === 'ok'} unknown={commissaire === 'inconnu'} />
      </Section>
      <Section id="acces" title="Accès"><Access orgId={o.id} userId={user.id} /></Section>
    </section>
  );
}
