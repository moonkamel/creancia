'use client';

import { useActionState } from 'react';
import { PROOF_LABELS, type ProofType } from '@/domain/proof';
import { addPaymentAction, addProofAction, type ActionState } from './actions';

const initial: ActionState = { error: null };

export function ProofForm({ invoiceId }: { invoiceId: string }) {
  const [state, action, pending] = useActionState(addProofAction.bind(null, invoiceId), initial);
  return (
    <form action={action} className="stack">
      <label htmlFor="type">Type de pièce</label>
      <select id="type" name="type" defaultValue="PREUVE_RECEPTION">
        {(Object.keys(PROOF_LABELS) as ProofType[]).map((t) => (
          <option key={t} value={t}>{PROOF_LABELS[t]}</option>
        ))}
      </select>
      <label htmlFor="file">Fichier de la pièce</label>
      <input id="file" name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.eml" required />
      {state.error && <p role="alert" className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>Ajouter la pièce</button>
    </form>
  );
}

export function PaymentForm({ invoiceId, defaultDate }: { invoiceId: string; defaultDate: string }) {
  const [state, action, pending] = useActionState(addPaymentAction.bind(null, invoiceId), initial);
  return (
    <form action={action} className="stack">
      <label htmlFor="amount">Montant reçu (€)</label>
      <input id="amount" name="amount" inputMode="decimal" required />
      <label htmlFor="date">Date du paiement</label>
      <input id="date" name="date" type="date" defaultValue={defaultDate} required />
      {state.error && <p role="alert" className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>Enregistrer le paiement</button>
    </form>
  );
}
