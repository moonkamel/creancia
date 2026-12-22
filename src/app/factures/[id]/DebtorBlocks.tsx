import { Submit } from '@/components/Submit';
import { DISPUTE_LABELS } from '@/domain/dispute';
import { Money } from '@/components/Money';
import { installmentStatus } from '@/domain/plan';
import { formatDate } from '@/lib/format';
import type { DebtorInstallment } from '@/server/debtor/view';
import { decidePlanAction, resolveDisputeAction } from './actions';
import { CopyField } from '@/components/CopyField';

const PLAN_LABELS = {
  EN_ATTENTE: 'Proposé par votre client : à examiner',
  ACCEPTE: 'Accepté : relances arrêtées',
  REFUSE: 'Refusé',
  ROMPU: 'Non respecté : relances reprises',
  TERMINE: 'Terminé',
} as const;

const parisDate = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long' }).format(d);

export interface DisputeBlock {
  id: string;
  reason: keyof typeof DISPUTE_LABELS;
  comment: string;
  createdAt: Date;
  pieces: string[];
}

export interface PlanBlock {
  id: string;
  status: keyof typeof PLAN_LABELS;
  proposedAt: Date;
  installments: DebtorInstallment[];
  /** Pénalités et indemnité déjà réclamées, laissées hors de l'échéancier. */
  chargesLeftOut: number;
}

const TONE_CLASS = { ok: 'chip stage-SOLDEE', late: 'chip stage-LITIGE', neutral: 'chip' } as const;

export function DisputeCard({ d, follow }: { d: DisputeBlock; follow: boolean }) {
  return (
    <div className="card stack" data-testid="litige">
      <h2>Litige signalé par votre client</h2>
      <p>
        <strong>{DISPUTE_LABELS[d.reason]}</strong> <span className="muted">· le {parisDate(d.createdAt)}</span>
      </p>
      {d.comment && <blockquote className="message-text">{d.comment}</blockquote>}
      {d.pieces.length > 0 && (
        <ul className="muted">
          {d.pieces.map((p, i) => <li key={i}>Pièce jointe : {p}</li>)}
        </ul>
      )}
      <p className="muted">Les relances sont arrêtées. Réglez le différend avec votre client, puis reprenez les relances si la facture reste due.</p>
      {follow && (
        <form action={resolveDisputeAction.bind(null, d.id)}>
          <Submit>Litige résolu : reprendre les relances</Submit>
        </form>
      )}
    </div>
  );
}

export function PlanCard({ p, error, today, decide }: { decide: boolean; p: PlanBlock; error: string | null; today: string }) {
  return (
    <div className="card stack" data-testid="echeancier">
      <h2>Échéancier</h2>
      <p>
        <span className="chip">{PLAN_LABELS[p.status]}</span> <span className="muted">proposé le {parisDate(p.proposedAt)}</span>
      </p>
      <ul className="installments">
        {p.installments.map((i) => {
          const st = installmentStatus(p.status, i, today);
          return (
            <li key={i.id} className="row-between">
              <span>{formatDate(i.dueDate)}</span>
              <Money cents={i.amount} />
              <span className={TONE_CLASS[st.tone]}>{st.label}</span>
            </li>
          );
        })}
      </ul>
      {p.chargesLeftOut > 0 && (
        <p className="muted" data-testid="penalites-hors-echeancier">
          Les pénalités de retard et l&apos;indemnité déjà réclamées (<Money cents={p.chargesLeftOut} />) ne font pas partie de l&apos;échéancier : vous pourrez les demander à part.
        </p>
      )}
      {p.status === 'EN_ATTENTE' && error && <p role="alert" className="error">{error}</p>}
      {decide && p.status === 'EN_ATTENTE' && (
        <div className="row">
          <form action={decidePlanAction.bind(null, p.id, 'accept')}><Submit>Accepter l&apos;échéancier</Submit></form>
          <form action={decidePlanAction.bind(null, p.id, 'refuse')}><Submit className="secondary">Refuser</Submit></form>
        </div>
      )}
    </div>
  );
}

export function ClientSpaceLink({ url }: { url: string }) {
  return (
    <div className="card stack">
      <h2>Espace de votre client</h2>
      <p className="muted">
        Votre client y paie en ligne ou par virement, propose un échéancier ou signale un problème. Chaque relance contient déjà ce lien ; copiez-le pour l&apos;envoyer vous-même (valable 60 jours).
      </p>
      <CopyField value={url} label="Lien de l'espace client" button="Copier le lien de l'espace client" done="Lien copié" />
    </div>
  );
}
