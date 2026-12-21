import { BLOCK_LABELS, MESSAGE_STATUS_LABELS } from '@/domain/reminder-rules';
import { STEP_LABELS } from '@/domain/scenario';
import { formatDate } from '@/lib/format';
import type { getReminderStatus } from '@/server/reminders/status';
import { decideMessageAction, setPausedAction } from './actions';
import { ClientEmailForm } from './Forms';

type Status = Awaited<ReturnType<typeof getReminderStatus>>;

export function Reminders({ status, invoiceId, clientId, paused, open }: { status: Status; invoiceId: string; clientId: string; paused: boolean; open: boolean }) {
  return (
    <div className="card stack" data-testid="relances">
      <h2>Relances</h2>
      {status.block ? (
        <p className="callout">{BLOCK_LABELS[status.block]}</p>
      ) : status.next ? (
        <p>Prochaine relance : {STEP_LABELS[status.next.kind].toLowerCase()}, le {formatDate(status.next.plannedFor)} au plus tôt.</p>
      ) : null}
      {status.block === 'SANS_EMAIL' && <ClientEmailForm clientId={clientId} />}
      {status.messages.length > 0 && (
        <ul className="invoice-list">
          {status.messages.map((m) => (
            <li key={m.id} className="stack-tight">
              <span>
                <strong>{STEP_LABELS[m.kind]}</strong> · <span className="chip">{MESSAGE_STATUS_LABELS[m.status]}</span>{' '}
                <span className="muted">{m.sentAt ? `envoyée le ${formatDate(m.sentAt.toISOString().slice(0, 10))}` : `prévue le ${formatDate(m.plannedFor)}`}</span>
              </span>
              {m.cancelReason && <span className="muted">{m.cancelReason}</span>}
              {m.error && <span className="error">{m.error}</span>}
              <details>
                <summary>{m.subject}</summary>
                <pre className="message-text">{m.text || m.body}</pre>
              </details>
              {(m.status === 'A_VALIDER' || m.status === 'REPORTE') && (
                <div className="row">
                  <form action={decideMessageAction.bind(null, m.id, 'approve')}><button type="submit">Approuver l&apos;envoi</button></form>
                  <form action={decideMessageAction.bind(null, m.id, 'refuse')}><button type="submit" className="secondary">Ne pas envoyer</button></form>
                </div>
              )}
              {m.status === 'ECHEC' && (
                <form action={decideMessageAction.bind(null, m.id, 'approve')}><button type="submit" className="secondary">Renvoyer</button></form>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <form action={setPausedAction.bind(null, invoiceId, !(paused || status.block === 'PAIEMENT_RECU'))}>
          <button type="submit" className="secondary">
            {paused || status.block === 'PAIEMENT_RECU' ? 'Reprendre les relances' : 'Mettre les relances en pause'}
          </button>
        </form>
      )}
    </div>
  );
}
