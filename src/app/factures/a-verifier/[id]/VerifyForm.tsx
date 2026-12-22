'use client';

import { useState, useTransition } from 'react';
import type { DraftChecks, DraftValues, UnconfirmedField } from '@/domain/draft';
import { attachDraftAction, confirmDraftAction, discardDraftAction, type DecisionState } from '../actions';

const FIELDS: Array<{ name: keyof DraftValues; label: string; type?: string; required?: boolean; inputMode?: 'decimal' | 'numeric' }> = [
  { name: 'clientName', label: 'Client', required: true },
  { name: 'number', label: 'Numéro de facture', required: true },
  { name: 'amountTtc', label: 'Montant TTC', required: true, inputMode: 'decimal' },
  { name: 'issueDate', label: 'Date de facture', type: 'date', required: true },
  { name: 'dueDate', label: 'Échéance', type: 'date', required: true },
  { name: 'alreadyPaid', label: 'Déjà payé (facultatif)', inputMode: 'decimal' },
  { name: 'clientSiren', label: 'SIREN du client (facultatif)', inputMode: 'numeric' },
  { name: 'clientEmail', label: 'E-mail du client', type: 'email' },
];

export function VerifyForm(props: {
  draftId: string;
  values: DraftValues;
  checks: DraftChecks;
  unconfirmed: UnconfirmedField[];
  /** Numéro d'une facture déjà enregistrée, s'il correspond à ce document. */
  existingNumber: string | null;
}) {
  const [values, setValues] = useState(props.values);
  const [ack, setAck] = useState(false);
  const [taken, setTaken] = useState(props.existingNumber);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { mustAck, toCheck } = props.checks;
  const number = values.number.trim();
  const exists = taken !== null && taken === number;

  function decide(action: () => Promise<DecisionState>) {
    setError(null);
    startTransition(async () => {
      // En cas de succès, l'action emmène à la page suivante : rien n'est renvoyé.
      const res = await action();
      if (!res) return;
      setError(res.error);
      if (res.exists) setTaken(number);
    });
  }

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        decide(() => (exists ? attachDraftAction(props.draftId, number) : confirmDraftAction(props.draftId, values, ack)));
      }}
    >
      {[...mustAck, ...toCheck].length > 0 && (
        <ul className="callout notes">
          {[...mustAck, ...toCheck].map((c) => <li key={c}>{c}</li>)}
        </ul>
      )}
      {FIELDS.map((f) => (
        <label key={f.name} className="stack-tight">
          {f.label}
          {props.unconfirmed.some((u) => u === f.name) ? ' (à vérifier)' : ''}
          <input
            name={f.name}
            type={f.type ?? 'text'}
            inputMode={f.inputMode}
            required={f.required && !exists}
            value={values[f.name]}
            onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
          />
        </label>
      ))}
      {!values.clientEmail.trim() && !exists && (
        <p className="muted">Sans adresse e-mail, cette facture ne pourra pas être relancée.</p>
      )}
      {exists ? (
        <p className="callout">
          La facture {number} est déjà enregistrée. Vous pouvez joindre ce document à son dossier : ses montants ne changeront pas.
        </p>
      ) : (
        mustAck.length > 0 && (
          <label className="check">
            <input type="checkbox" required checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>J&apos;ai vérifié : c&apos;est une facture en euros, émise par mon entreprise.</span>
          </label>
        )
      )}
      {error && !exists && <p role="alert" className="error">{error}</p>}
      <div className="actions">
        <button type="submit" disabled={pending} aria-busy={pending}>{exists ? `Joindre à la facture ${number}` : 'Confirmer'}</button>
        <button type="button" className="secondary" disabled={pending} onClick={() => startTransition(() => discardDraftAction(props.draftId))}>
          Écarter
        </button>
      </div>
      <p className="muted small">Écarter supprime ce document de Créancia. Aucune relance ne part avant votre confirmation.</p>
    </form>
  );
}
