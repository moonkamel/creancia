import { formatEuros } from '@/domain/compose';
import { BLOCK_LABELS, MESSAGE_STATUS_LABELS } from '@/domain/reminder-rules';
import { STEP_LABELS } from '@/domain/scenario';
import { prisma } from '@/server/db';
import { blockFor, loadInvoiceState, outstandingOf } from '@/server/reminders/state';
import { verifyToken } from '@/server/tokens';
import { LinkActions } from './LinkActions';
import type { LinkAction } from './actions';

export const dynamic = 'force-dynamic';

/** Page ouverte depuis un e-mail : elle n'affiche que de l'information, chaque action passe par un bouton. */
export default async function LinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const v = verifyToken(token);
  const message = 'messageId' in v ? await prisma.message.findUnique({ where: { id: v.messageId } }) : null;
  const state = message ? await loadInvoiceState(message.invoiceId) : null;
  if (!message || !state) {
    return (
      <section className="narrow card stack">
        <h1>Lien expiré</h1>
        <p>Ce lien n&apos;est plus valable. Connectez-vous à Créancia pour retrouver ce message.</p>
      </section>
    );
  }
  const block = blockFor(state);
  const pending = ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'].includes(message.status);
  const actions: LinkAction[] = [];
  if (message.status === 'A_VALIDER' || message.status === 'REPORTE') actions.push('approve');
  if (pending) actions.push('refuse');
  if (outstandingOf(state) > 0) actions.push('paid');
  if (!state.remindersPaused && outstandingOf(state) > 0) actions.push('pause');

  return (
    <section className="narrow stack">
      <div className="card stack">
        <p className="muted">{STEP_LABELS[message.kind]} · {MESSAGE_STATUS_LABELS[message.status]}</p>
        <h1>{state.client.name} — facture {state.number}</h1>
        <p>Restant dû : <strong>{formatEuros(outstandingOf(state))}</strong></p>
        {block && <p className="callout">{BLOCK_LABELS[block]}</p>}
        {actions.length > 0 && <LinkActions token={token} actions={actions} />}
      </div>
      <article className="card stack">
        <p className="muted">Objet : {message.subject}</p>
        <pre className="message-text">{message.text || message.body}</pre>
      </article>
    </section>
  );
}
