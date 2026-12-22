import { formatEuros, groupIban } from '@/domain/compose';
import { addDays, todayParis } from '@/domain/dates';
import { PLAN_MAX_FIRST_DELAY_DAYS } from '@/domain/plan';
import { formatDate } from '@/lib/format';
import { getDebtorView, type DebtorView } from '@/server/debtor/view';
import { verifyDebtorToken } from '@/server/tokens';
import { CopyButton } from '@/components/CopyField';
import { Icon } from '@/components/Icon';
import { CheckoutButton, DisputeForm, PlanForm } from './DebtorForms';

export const dynamic = 'force-dynamic';

const parisDate = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long' }).format(d);

function Head() {
  return (
    <>
      <meta name="robots" content="noindex, nofollow" />
      <meta name="referrer" content="no-referrer" />
    </>
  );
}

function Transfer({ v }: { v: DebtorView }) {
  if (!v.iban) return <p className="muted">Pour régler par virement, contactez {v.orgName} qui vous communiquera ses coordonnées bancaires.</p>;
  return (
    <>
    <dl className="breakdown transfer">
      <dt>IBAN</dt>
      <dd className="nowrap-group">{groupIban(v.iban)}</dd>
      {v.bic && (<><dt>BIC</dt><dd>{v.bic}</dd></>)}
      <dt>Bénéficiaire</dt>
      <dd>{v.orgName}</dd>
      <dt>Référence à indiquer</dt>
      <dd><strong>{v.reference}</strong></dd>
    </dl>
    <CopyButton value={groupIban(v.iban)} label="Copier l'IBAN" done="IBAN copié" />
    </>
  );
}

/** Espace du client débiteur. Lecture seule : chaque action passe par un bouton (POST). */
export default async function DebtorPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ paiement?: string }>;
}) {
  const { token } = await params;
  const { paiement } = await searchParams;
  const verified = verifyDebtorToken(token);
  const today = todayParis();
  const v = 'invoiceId' in verified ? await getDebtorView(verified.invoiceId, today) : null;
  if (!v) {
    return (
      <section className="narrow card stack">
        <Head />
        <h1>Lien expiré</h1>
        <p>Ce lien n&apos;est plus valable. Contactez l&apos;entreprise qui vous a écrit pour en recevoir un nouveau.</p>
      </section>
    );
  }

  // Virement possible tant que la facture reste due, y compris pendant l'examen d'une proposition d'échéancier.
  const open = v.state === 'A_PAYER' || v.state === 'ECHEANCIER' || v.state === 'ECHEANCIER_DEMANDE';
  // Retour du paiement en ligne : pas de second paiement en attendant la confirmation de Stripe.
  const canPayOnline = v.onlinePayment && !v.pendingDebit && paiement !== 'merci';
  const next = v.state === 'ECHEANCIER' ? v.plan?.installments.find((i) => i.remaining > 0) : undefined;
  return (
    <section className="narrow page debtor">
      <Head />
      {paiement === 'merci' && !v.pendingDebit && <p role="status" className="callout">Merci, votre paiement est en cours de traitement.</p>}
      {v.pendingDebit && open && (
        <p role="status" className="callout">Votre prélèvement est en cours : votre banque doit le confirmer, sous quelques jours. Vous n&apos;avez rien d&apos;autre à faire.</p>
      )}
      <div className="card stack">
        <h1>
          {v.state === 'SOLDEE' ? `Facture ${v.invoiceNumber} de ${v.orgName}` : (
            <>{v.clientName} doit <span className="amount nowrap">{formatEuros(v.totalDue)}</span> à {v.orgName}</>
          )}
        </h1>
        <p className="muted">Facture {v.invoiceNumber} du {formatDate(v.issueDate)}, échéance le {formatDate(v.dueDate)}</p>
        {v.state === 'A_PAYER' && canPayOnline && <CheckoutButton token={token} label={`Payer maintenant ${formatEuros(v.totalDue)}`} />}
        {v.charges && (
          <dl className="breakdown">
            <dt>Restant dû sur la facture</dt>
            <dd>{formatEuros(v.outstanding)}</dd>
            {v.charges.penalties > 0 && (<><dt>Pénalités de retard</dt><dd>{formatEuros(v.charges.penalties)}</dd></>)}
            {v.charges.indemnity > 0 && (<><dt>Indemnité forfaitaire de recouvrement</dt><dd>{formatEuros(v.charges.indemnity)}</dd></>)}
            <dt><strong>Total</strong></dt>
            <dd><strong>{formatEuros(v.charges.totalDue)}</strong></dd>
          </dl>
        )}
        {v.hasInvoicePdf && (
          <form method="post" action={`/d/${token}/facture`}>
            <button type="submit" className="secondary">Télécharger la facture (PDF)</button>
          </form>
        )}
      </div>

      {v.state === 'SOLDEE' && <p className="notice row"><Icon name="check" /> Cette facture est réglée. Merci.</p>}
      {v.state === 'ECHEANCIER_DEMANDE' && <p className="card">Votre proposition a été transmise à {v.orgName}. Vous recevrez sa réponse par e-mail.</p>}
      {v.state === 'CONTESTEE' && (
        <p className="card">
          Vous avez signalé un problème le {v.dispute ? parisDate(v.dispute.createdAt) : 'récemment'}. {v.orgName} reviendra vers vous.
        </p>
      )}

      {v.state === 'ECHEANCIER' && v.plan && (
        <div className="card stack">
          <h2>Votre échéancier</h2>
          <ul className="installments">
            {v.plan.installments.map((i) => (
              <li key={i.id} className="row-between">
                <span>{formatDate(i.dueDate)}</span>
                <span>{formatEuros(i.amount)}</span>
                <span className={i.remaining === 0 ? 'chip stage-SOLDEE' : 'chip'}>{i.remaining === 0 ? 'Payée' : i.remaining < i.amount ? `Reste ${formatEuros(i.remaining)}` : 'À payer'}</span>
              </li>
            ))}
          </ul>
          {next && canPayOnline && <CheckoutButton token={token} label={`Payer la prochaine mensualité (${formatEuros(next.remaining)})`} />}
        </div>
      )}

      {open && (
        <>
          <div className="card stack">
            <h2>Payer par virement</h2>
            <Transfer v={v} />
          </div>
        </>
      )}

      {v.state === 'A_PAYER' && (
        <>
          <details className="card">
            <summary>Proposer un échéancier</summary>
            <p className="muted">Réglez en plusieurs fois, de 2 à 6 mensualités. Les relances s&apos;arrêtent dès votre proposition.</p>
            <PlanForm token={token} min={addDays(today, 1)} max={addDays(today, PLAN_MAX_FIRST_DELAY_DAYS)} suggested={addDays(today, 7)} />
          </details>
          <details className="card">
            <summary>Signaler un problème sur cette facture</summary>
            <p className="muted">Prestation non livrée, non conforme, déjà payée… votre message sera transmis à {v.orgName} et les relances s&apos;arrêteront.</p>
            <DisputeForm token={token} />
          </details>
        </>
      )}

      <p className="muted small">
        Les messages que vous recevez peuvent être rédigés avec l&apos;aide d&apos;une intelligence artificielle, à partir de modèles validés par {v.orgName}.
        Cet espace est réservé à la facture {v.invoiceNumber} ; il n&apos;expose aucune autre information.
      </p>
    </section>
  );
}
