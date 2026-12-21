import { DISPUTE_LABELS } from '@/domain/dispute';
import { Money } from '@/components/Money';
import { formatDate } from '@/lib/format';
import type { DebtorInstallment } from '@/server/debtor/view';
import { decidePlanAction, resolveDisputeAction } from './actions';
import { CopyLink } from './CopyLink';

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
}

export function DisputeCard({ d }: { d: DisputeBlock }) {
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
      <form action={resolveDisputeAction.bind(null, d.id)}>
        <button type="submit">Litige résolu : reprendre les relances</button>
      </form>
    </div>
  );
}

export function PlanCard({ p, error }: { p: PlanBlock; error: string | null }) {
  return (
    <div className="card stack" data-testid="echeancier">
      <h2>Échéancier</h2>
      <p>
        <span className="chip">{PLAN_LABELS[p.status]}</span> <span className="muted">proposé le {parisDate(p.proposedAt)}</span>
      </p>
      <ul className="installments">
        {p.installments.map((i) => (
          <li key={i.id} className="row-between">
            <span>{formatDate(i.dueDate)}</span>
            <Money cents={i.amount} />
            <span className={i.remaining === 0 && p.status === 'ACCEPTE' ? 'chip stage-SOLDEE' : 'chip'}>
              {p.status !== 'ACCEPTE' ? `Mensualité ${i.rank}` : i.remaining === 0 ? 'Payée' : 'À venir'}
            </span>
          </li>
        ))}
      </ul>
      {p.status === 'EN_ATTENTE' && error && <p role="alert" className="error">{error}</p>}
      {p.status === 'EN_ATTENTE' && (
        <div className="row">
          <form action={decidePlanAction.bind(null, p.id, 'accept')}><button type="submit">Accepter l&apos;échéancier</button></form>
          <form action={decidePlanAction.bind(null, p.id, 'refuse')}><button type="submit" className="secondary">Refuser</button></form>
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
      <CopyLink url={url} />
    </div>
  );
}
