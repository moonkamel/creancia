'use client';

import { useActionState } from 'react';
import { FileDrop } from '@/components/FileDrop';
import { PROOF_LABELS, type ProofType } from '@/domain/proof';
import { addPaymentAction, addProofAction, type ActionState } from './actions';
import { setClientEmailAction, type EmailState } from '../../clients/[id]/actions';

const initial: ActionState = { error: null };

export function ProofForm({ invoiceId }: { invoiceId: string }) {
  const [state, action, pending] = useActionState(addProofAction.bind(null, invoiceId), initial);
  return (
    <form action={action} className="stack">
      <div className="field">
      <label htmlFor="type">Type de pièce</label>
      <select id="type" name="type" defaultValue="PREUVE_RECEPTION">
        {(Object.keys(PROOF_LABELS) as ProofType[]).map((t) => (
          <option key={t} value={t}>{PROOF_LABELS[t]}</option>
        ))}
      </select>
      </div>
      <FileDrop label="Fichier de la pièce" name="file" accept=".pdf,.png,.jpg,.jpeg,.eml" required />
      {state.error && <p role="alert" className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>Ajouter la pièce</button>
    </form>
  );
}

export function PaymentForm({ invoiceId, defaultDate }: { invoiceId: string; defaultDate: string }) {
  const [state, action, pending] = useActionState(addPaymentAction.bind(null, invoiceId), initial);
  return (
    <form action={action} className="stack">
      <div className="field">
        <label htmlFor="amount">Montant reçu (€)</label>
        <input id="amount" name="amount" inputMode="decimal" required />
      </div>
      <div className="field">
        <label htmlFor="date">Date du paiement</label>
        <input id="date" name="date" type="date" defaultValue={defaultDate} required />
      </div>
      {state.error && <p role="alert" className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>Enregistrer le paiement</button>
    </form>
  );
}

export function ClientEmailForm({ clientId }: { clientId: string }) {
  const [state, action, pending] = useActionState(setClientEmailAction.bind(null, clientId), { error: null } as EmailState);
  return (
    <form action={action} className="stack">
      <div className="field">
        <label htmlFor="client-email">E-mail du client pour les relances</label>
        <input id="client-email" name="email" type="email" required />
      </div>
      {state.error && <p role="alert" className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>Enregistrer l&apos;adresse</button>
    </form>
  );
}
