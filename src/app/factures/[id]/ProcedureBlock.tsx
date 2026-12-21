import { PROCEDURE_STATUS_LABELS, nextStatuses, type ProcedureStatus } from '@/domain/dossier';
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

export function ProcedureBlock({ p, disputeAfter, error, today }: { p: ProcedureBlockData; disputeAfter: boolean; error: string | null; today: string }) {
  const next = nextStatuses(p.status);
  return (
    <div className="card stack" data-testid="procedure">
      <h2>Chez le commissaire de justice</h2>
      {disputeAfter && (
        <p role="alert" className="error">
          Votre client conteste la facture depuis l&apos;envoi du dossier : prévenez votre commissaire de justice, la procédure sans juge n&apos;est plus possible.
        </p>
      )}
      <p>
        Dossier transmis le {parisDate(p.sentAt)} à <strong>{p.bailiff.name}</strong>, {p.bailiff.office}.
      </p>
      <p className="muted">{PROCEDURE_REASONS[p.type as Procedure] ?? ''}</p>
      {!p.mailed && (
        <div className="callout stack">
          <p>L&apos;e-mail au commissaire de justice n&apos;est pas parti.</p>
          <form action={resendDossierAction.bind(null, p.id)}>
            <button type="submit">Renvoyer au commissaire</button>
          </form>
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
      {next.length > 0 && (
        <form action={addProcedureEventAction.bind(null, p.id)} className="stack">
          <h3>Ajouter une étape</h3>
          <label htmlFor="proc-status">Étape</label>
          <select id="proc-status" name="status" defaultValue={next[0]}>
            {next.map((s) => <option key={s} value={s}>{PROCEDURE_STATUS_LABELS[s]}</option>)}
          </select>
          <label htmlFor="proc-date">Date</label>
          <input id="proc-date" name="date" type="date" defaultValue={today} max={today} required />
          <label htmlFor="proc-note">Note (facultatif)</label>
          <input id="proc-note" name="note" maxLength={500} />
          <button type="submit">Ajouter l&apos;étape</button>
        </form>
      )}
    </div>
  );
}
