import Link from 'next/link';
import { todayParis } from '@/domain/dates';
import { daysBetween } from '@/domain/dates';
import { Money } from '@/components/Money';
import { ProofDots } from '@/components/ProofDots';
import { formatDate, lateLabel } from '@/lib/format';
import { getDashboard, STAGE_LABELS, type InvoiceStage } from '@/server/invoice-view';
import { requireOrganisation } from '@/server/session';
import { countDrafts } from '@/server/invoices/drafts';
import { getReminderDashboard } from '@/server/reminders/status';
import { STEP_LABELS } from '@/domain/scenario';
import { MESSAGE_STATUS_LABELS } from '@/domain/reminder-rules';

export const dynamic = 'force-dynamic';

const STAGES: InvoiceStage[] = ['A_VENIR', 'EN_RETARD', 'LITIGE', 'PRETE', 'EN_PROCEDURE', 'SOLDEE'];

export default async function Home() {
  const { organisation } = await requireOrganisation();
  const asOf = todayParis();
  const d = await getDashboard(organisation.id, asOf);
  const r = await getReminderDashboard(organisation.id, asOf);
  const drafts = await countDrafts(organisation.id);

  return (
    <section className="stack">
      <header className="row-between">
        <div>
          <p className="muted">{organisation.name}</p>
          <h1>Tableau de bord</h1>
        </div>
        <Link className="button" href="/import">Importer des factures</Link>
      </header>

      <div className="kpis">
        <div className="card kpi" data-testid="kpi-to-collect">
          <span className="muted">À encaisser</span>
          <strong><Money cents={d.toCollect} /></strong>
        </div>
        <div className="card kpi" data-testid="kpi-overdue">
          <span className="muted">En retard</span>
          <strong><Money cents={d.overdue} /></strong>
        </div>
        <div className="card kpi" data-testid="kpi-dso">
          <span className="muted">Délai moyen de paiement</span>
          <strong>{d.dsoDays === null ? '—' : `${d.dsoDays} jours`}</strong>
        </div>
        <div className="card kpi" data-testid="kpi-recovery">
          <span className="muted">Encaissé (factures échues de 1 à 6 mois)</span>
          <strong>{d.recoveryRatePct === null ? '—' : `${d.recoveryRatePct} %`}</strong>
        </div>
        {d.delayToTitleDays !== null && (
          <div className="card kpi" data-testid="kpi-title">
            <span className="muted">Délai moyen jusqu&apos;à l&apos;ordre de payer</span>
            <strong>{d.delayToTitleDays} j</strong>
          </div>
        )}
      </div>

      {!r.active && (
        <p className="callout" data-testid="relances-inactives">
          Les relances automatiques ne sont pas activées. <Link href="/relances">Relire les modèles et activer</Link>
        </p>
      )}
      {r.toValidate.length > 0 && (
        <div className="card stack" data-testid="a-valider">
          <h2>À valider</h2>
          <ul className="invoice-list">
            {r.toValidate.map((m) => (
              <li key={m.messageId}>
                <Link href={`/factures/${m.invoiceId}`}>{m.clientName} · {m.number}</Link>{' '}
                <span className="muted">{STEP_LABELS[m.kind]} · {MESSAGE_STATUS_LABELS[m.status]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(drafts > 0 || r.plansToReview.length > 0 || r.openDisputes.length > 0 || r.prescriptionSoon.length > 0 || r.stoppedByPartialPayment.length > 0) && (
        <div className="card stack" data-testid="a-traiter">
          <h2>À traiter</h2>
          <ul className="invoice-list">
            {drafts > 0 && (
              <li data-testid="factures-a-verifier">
                <Link href="/factures/a-verifier">{drafts} facture{drafts > 1 ? 's' : ''} à vérifier</Link>{' '}
                <span className="muted">Aucune relance ne part avant votre confirmation.</span>
              </li>
            )}
            {r.plansToReview.map((p) => (
              <li key={p.planId}>
                <Link href={`/factures/${p.invoiceId}`}>{p.clientName} · {p.number}</Link>{' '}
                <span className="muted">Échéancier proposé : à accepter ou refuser</span>
              </li>
            ))}
            {r.openDisputes.map((d) => (
              <li key={d.disputeId}>
                <Link href={`/factures/${d.invoiceId}`}>{d.clientName} · {d.number}</Link>{' '}
                <span className="muted">Litige signalé : {d.reason}</span>
              </li>
            ))}
            {r.stoppedByPartialPayment.map((p) => (
              <li key={p.invoiceId} data-testid="paiement-partiel">
                <Link href={`/factures/${p.invoiceId}`}>{p.clientName} · {p.number}</Link>{' '}
                <span className="muted">
                  Paiement partiel reçu, relances arrêtées : il reste <Money cents={p.outstanding} />. Reprenez-les depuis la fiche si le reste est dû.
                </span>
              </li>
            ))}
            {r.prescriptionSoon.map((p) => (
              <li key={p.invoiceId} data-testid="prescription">
                <Link href={`/factures/${p.invoiceId}`}>{p.clientName}, facture {p.number}</Link>{' '}
                <span className="error">: au-delà du {formatDate(p.prescriptionDate)}, vous ne pourrez plus la réclamer en justice.</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.missingEmail > 0 && (
        <p className="callout">{r.missingEmail} facture{r.missingEmail > 1 ? 's' : ''} en retard sans e-mail client : ouvrez-les pour l&apos;ajouter.</p>
      )}

      <p className="chips">
        {STAGES.map((s) => (
          <span key={s} className={`chip stage-${s}`}>{STAGE_LABELS[s]} : {d.counts[s]}</span>
        ))}
      </p>

      {d.invoices.length === 0 ? (
        <div className="card">
          <p>Aucune facture pour l'instant.</p>
          <Link href="/import">Importer des factures</Link>
        </div>
      ) : (
        <ul className="invoice-list">
          {d.invoices.map((v) => (
            <li key={v.id} className="card invoice-row" data-testid="invoice-row">
              <div className="invoice-main">
                <Link href={`/factures/${v.id}`}>
                  <strong>{v.clientName}</strong> · {v.number}
                </Link>
                <span className="muted">Échéance {formatDate(v.dueDate)}</span>
              </div>
              <div className="invoice-meta">
                <Money cents={v.outstanding > 0 ? v.outstanding : v.amountTtc} />
                <span className="muted">{lateLabel(v.outstanding > 0 ? daysBetween(v.dueDate, asOf) : 0)}</span>
                <span className={`chip stage-${v.stage}`}>{STAGE_LABELS[v.stage]}</span>
                {v.chargesError && <span className="chip stage-LITIGE" title={v.chargesError}>Taux manquant</span>}
                <ProofDots dots={v.proof.dots} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
