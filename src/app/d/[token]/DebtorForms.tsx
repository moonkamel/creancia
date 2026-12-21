'use client';

import { useActionState } from 'react';
import { DISPUTE_LABELS } from '@/domain/dispute';
import { checkoutAction, disputeAction, proposePlanAction, type DebtorFormState } from './actions';

const initial: DebtorFormState = { done: null, error: null };

function Done({ token, text }: { token: string; text: string }) {
  return (
    <div role="status" className="callout stack">
      <p className="muted">{text}</p>
      <a href={`/d/${token}`}>Voir la page à jour</a>
    </div>
  );
}

export function CheckoutButton({ token, label }: { token: string; label: string }) {
  const [state, run, pending] = useActionState(checkoutAction.bind(null, token), initial);
  return (
    <form action={run} className="stack">
      <button type="submit" disabled={pending}>{pending ? 'Ouverture du paiement…' : label}</button>
      <p className="muted small">Carte bancaire ou prélèvement SEPA, sur la page sécurisée de Stripe.</p>
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}

export function PlanForm({ token, min, max, suggested }: { token: string; min: string; max: string; suggested: string }) {
  const [state, run, pending] = useActionState(proposePlanAction.bind(null, token), initial);
  if (state.done) return <Done token={token} text={state.done} />;
  return (
    <form action={run} className="stack">
      <label className="stack-tight">
        Nombre de mensualités
        <select name="count" defaultValue="3">
          {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} mensualités</option>)}
        </select>
      </label>
      <label className="stack-tight">
        Date de la première mensualité
        <input type="date" name="firstDate" min={min} max={max} defaultValue={suggested} required />
      </label>
      <button type="submit" className="secondary" disabled={pending}>Proposer cet échéancier</button>
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}

export function DisputeForm({ token }: { token: string }) {
  const [state, run, pending] = useActionState(disputeAction.bind(null, token), initial);
  if (state.done) return <Done token={token} text={state.done} />;
  return (
    <form action={run} className="stack">
      <label className="stack-tight">
        Motif
        <select name="reason" required defaultValue="">
          <option value="" disabled>Choisissez…</option>
          {Object.entries(DISPUTE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label className="stack-tight">
        Commentaire (obligatoire pour « Autre »)
        <textarea name="comment" maxLength={1000} rows={4} />
      </label>
      <label className="stack-tight">
        Pièces justificatives (3 au plus : PDF, PNG ou JPEG)
        <input type="file" name="pieces" multiple accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" />
      </label>
      <button type="submit" className="secondary" disabled={pending}>Signaler le problème</button>
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}
