import { Submit } from '@/components/Submit';
import { PROCEDURE_STATUS_LABELS, disputeConsequence, nextStatuses, type ProcedureStatus } from '@/domain/dossier';
import { PROCEDURE_REASONS, type Procedure } from '@/domain/routing';
import { formatDate } from '@/lib/format';
import { addProcedureEventAction, resendDossierAction } from './dossier/actions';

export interface ProcedureBlockData {
  id: string;
  type: string;
  status: ProcedureStatus;
  sentAt: Date;
  mailed: boolean;
  bailiff: { name: string; office: string };
  events: Array<{ id: string; status: ProcedureStatus; date: string; note: string }>;
}

const parisDate = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long' }).format(d);

export function ProcedureBlock({
  p, disputeAfter, resendBlocked, error, notice, today, decide,
}: { decide: boolean; p: ProcedureBlockData; disputeAfter: boolean; resendBlocked: string | null; error: string | null; notice: string | null; today: string }) {
  const open = p.status !== 'REGLEE' && p.status !== 'ABANDONNEE';
  const next = nextStatuses(p.status);
  return (
    <div className="card stack" data-testid="procedure">
      <h2>Chez le commissaire de justice</h2>
      {disputeAfter && (
        <p role="alert" className="error">
          Votre client conteste la facture depuis l&apos;envoi du dossier : prévenez votre commissaire de justice, {disputeConsequence(p.type)}.
        </p>
      )}
      <p>
        Dossier transmis le {parisDate(p.sentAt)} à <strong>{p.bailiff.name}</strong>, {p.bailiff.office}.
      </p>
      <p className="muted">{PROCEDURE_REASONS[p.type as Procedure] ?? ''}</p>
      {notice && <p role="status" className="callout">{notice}</p>}
      {decide && open && p.mailed && !resendBlocked && (
        <form action={resendDossierAction.bind(null, p.id)} className="stack">
          <p className="muted">Le lien envoyé au commissaire de justice reste valable 30 jours : renvoyez-le s&apos;il en a besoin.</p>
          <Submit className="secondary">Renvoyer au commissaire</Submit>
        </form>
      )}
      {decide && open && !p.mailed && (
        <div className="callout stack">
          <p>L&apos;e-mail au commissaire de justice n&apos;est pas parti.</p>
          {resendBlocked ? <p>{resendBlocked}</p> : (
            <form action={resendDossierAction.bind(null, p.id)}>
              <Submit>Renvoyer au commissaire</Submit>
            </form>
          )}
        </div>
      )}
      <ol className="stack" data-testid="etapes">
        {p.events.map((e) => (
          <li key={e.id}>
            <strong>{PROCEDURE_STATUS_LABELS[e.status]}</strong> <span className="muted">· {formatDate(e.date)}</span>
            {e.note && <span className="muted"> — {e.note}</span>}
          </li>
        ))}
      </ol>
      {error && <p role="alert" className="error">{error}</p>}
      {decide && next.length > 0 && (
        <details open={!!error}>
        <summary>Ajouter une étape</summary>
        <form action={addProcedureEventAction.bind(null, p.id)} className="stack">
          <div className="field">
          <label htmlFor="proc-status">Étape</label>
          <select id="proc-status" name="status" defaultValue={next[0]}>
            {next.map((s) => <option key={s} value={s}>{PROCEDURE_STATUS_LABELS[s]}</option>)}
          </select>
          </div>
          <div className="field">
          <label htmlFor="proc-date">Date</label>
          <input id="proc-date" name="date" type="date" defaultValue={today} max={today} required />
          </div>
          <div className="field">
          <label htmlFor="proc-note">Note (facultatif)</label>
          <input id="proc-note" name="note" maxLength={500} />
          </div>
          <Submit>Ajouter l&apos;étape</Submit>
        </form>
        </details>
      )}
    </div>
  );
}
