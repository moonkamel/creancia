import Link from 'next/link';
import { todayParis } from '@/domain/dates';
import { daysBetween } from '@/domain/dates';
import { Money } from '@/components/Money';
import { ProofDots } from '@/components/ProofDots';
import { formatDate, lateLabel } from '@/lib/format';
import { getDashboard, STAGE_LABELS, type InvoiceStage } from '@/server/invoice-view';
import { requireOrganisation } from '@/server/session';

export const dynamic = 'force-dynamic';

const STAGES: InvoiceStage[] = ['A_VENIR', 'EN_RETARD', 'LITIGE', 'PRETE', 'SOLDEE'];

export default async function Home() {
  const { organisation } = await requireOrganisation();
  const asOf = todayParis();
  const d = await getDashboard(organisation.id, asOf);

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
      </div>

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
