import { BLOCK_LABELS, MESSAGE_STATUS_LABELS } from '@/domain/reminder-rules';
import { todayParis } from '@/domain/dates';
import { displayPhone } from '@/domain/phone';
import { STEP_LABELS } from '@/domain/scenario';
import Link from 'next/link';
import type { SmsMessage } from '@/generated/prisma/client';
import { formatDate } from '@/lib/format';
import type { getReminderStatus } from '@/server/reminders/status';
import { Submit } from '@/components/Submit';
import { decideMessageAction, setPausedAction } from './actions';
import { ClientEmailForm } from './Forms';

const CHIP: Partial<Record<string, string>> = { ENVOYE: ' stage-SOLDEE', A_VALIDER: ' stage-PRETE', REPORTE: ' stage-EN_RETARD', ECHEC: ' stage-LITIGE' };

/** Le lien personnel du client permet d'agir à sa place : masqué pour qui consulte seulement. */
const hideClientLink = (text: string) => text.replace(/\/d\/[\w.-]+/g, '/d/…');

type Status = Awaited<ReturnType<typeof getReminderStatus>>;

export function Reminders({ status, invoiceId, clientId, paused, open, follow, decide, sms }: { follow: boolean; decide: boolean; sms: SmsMessage[]; status: Status; invoiceId: string; clientId: string; paused: boolean; open: boolean }) {
  return (
    <div className="card stack" data-testid="relances">
      <h2>Relances</h2>
      {status.block ? (
        <p className="callout">
          {BLOCK_LABELS[status.block]}
          {status.block === 'VIREMENT_A_CONFIRMER' && follow && <>. <Link href="/virements">Répondre</Link></>}
        </p>
      ) : status.next ? (
        <p>Prochaine relance : {STEP_LABELS[status.next.kind].toLowerCase()}, le {formatDate(status.next.plannedFor)} au plus tôt.</p>
      ) : null}
      {follow && status.block === 'SANS_EMAIL' && <ClientEmailForm clientId={clientId} />}
      {status.messages.length > 0 && (
        <ul className="messages">
          {status.messages.map((m) => (
            <li key={m.id}>
              <span className="row">
                <strong>{STEP_LABELS[m.kind]}</strong> <span className={`chip${CHIP[m.status] ?? ''}`}>{MESSAGE_STATUS_LABELS[m.status]}</span>{' '}
                <span className="muted">{m.sentAt ? `envoyée le ${formatDate(m.sentAt.toISOString().slice(0, 10))}` : `prévue le ${formatDate(m.plannedFor)}`}</span>
              </span>
              {m.cancelReason && <span className="muted">{m.cancelReason}</span>}
              {m.error && <span className="error">{m.error}</span>}
              <details>
                <summary>{m.subject}</summary>
                <pre className="message-text">{follow ? m.text || m.body : hideClientLink(m.text || m.body)}</pre>
              </details>
              {follow && (m.status === 'A_VALIDER' || m.status === 'REPORTE') && (
                <div className="row">
                  {decide && <form action={decideMessageAction.bind(null, m.id, 'approve')}><Submit>Approuver l&apos;envoi</Submit></form>}
                  <form action={decideMessageAction.bind(null, m.id, 'refuse')}><Submit className="secondary">Ne pas envoyer</Submit></form>
                </div>
              )}
              {decide && m.status === 'ECHEC' && (
                <form action={decideMessageAction.bind(null, m.id, 'approve')}><Submit className="secondary">Renvoyer</Submit></form>
              )}
            </li>
          ))}
        </ul>
      )}
      {sms.length > 0 && (
        <ul className="messages" data-testid="sms">
          {sms.map((m) => (
            <li key={m.id}>
              <span className="row">
                <strong>SMS</strong> <span className={`chip${m.status === 'ENVOYE' ? ' stage-SOLDEE' : ' stage-LITIGE'}`}>{m.status === 'ENVOYE' ? 'Envoyé' : 'Non confirmé'}</span>{' '}
                <span className="muted">au {displayPhone(m.phone)}, le {formatDate(todayParis(m.createdAt))}</span>
              </span>
              {m.error && <span className="error">{m.error}</span>}
              <details><summary>Lire le SMS</summary><p className="message-text">{m.text.replace(/\/s\/\S+$/, '/s/…')}</p></details>
            </li>
          ))}
        </ul>
      )}
      {follow && open && (
        <form action={setPausedAction.bind(null, invoiceId, !(paused || status.block === 'PAIEMENT_RECU'))}>
          <Submit className="secondary">
            {paused || status.block === 'PAIEMENT_RECU' ? 'Reprendre les relances' : 'Mettre les relances en pause'}
          </Submit>
        </form>
      )}
    </div>
  );
}
