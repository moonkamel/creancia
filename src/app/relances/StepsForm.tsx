'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { STEP_LABELS, type StepKind } from '@/domain/scenario';
import { activationAction, saveStepsAction, type ActivationState, type StepsState } from './actions';

export interface StepView {
  kind: StepKind;
  offsetDays: number;
  enabled: boolean;
  subjectTemplate: string;
  bodyTemplate: string;
  preview: string;
}

export function StepsForm({ steps }: { steps: StepView[] }) {
  const [state, action, pending] = useActionState(saveStepsAction, { errors: {} } as StepsState);
  return (
    <form action={action} className="stack">
      {steps.map((s) => (
        <fieldset key={s.kind} className="card stack" data-testid={`step-${s.kind}`}>
          <legend><strong>{STEP_LABELS[s.kind]}</strong></legend>
          <label className="row">
            <input type="checkbox" name={`${s.kind}.enabled`} defaultChecked={s.enabled} /> Étape active
          </label>
          <label htmlFor={`${s.kind}.offset`}>Jours après l&apos;échéance (négatif : avant)</label>
          <input id={`${s.kind}.offset`} name={`${s.kind}.offset`} inputMode="numeric" defaultValue={s.offsetDays} required />
          <label htmlFor={`${s.kind}.subject`}>Objet</label>
          <input id={`${s.kind}.subject`} name={`${s.kind}.subject`} defaultValue={s.subjectTemplate} required />
          <label htmlFor={`${s.kind}.body`}>Texte (l&apos;IA l&apos;adapte au ton et au contexte, sans en changer le sens)</label>
          <textarea id={`${s.kind}.body`} name={`${s.kind}.body`} rows={6} defaultValue={s.bodyTemplate} required />
          <p className="muted">Champs possibles : {'{client}'}, {'{entreprise}'}, {'{facture}'}. Les montants, l&apos;IBAN et les mentions légales sont ajoutés automatiquement.</p>
          {state.errors[s.kind]?.map((e) => <p key={e} role="alert" className="error">{e}</p>)}
          <details>
            <summary>Aperçu avec une facture d&apos;exemple</summary>
            <pre className="message-text">{s.preview}</pre>
          </details>
        </fieldset>
      ))}
      {state.error && <p role="alert" className="error">{state.error}</p>}
      {state.ok && <p role="status">Modèles enregistrés.</p>}
      <button type="submit" disabled={pending}>Enregistrer les modèles</button>
    </form>
  );
}

export function ActivationForm({ active, since, hasIban }: { active: boolean; since: string | null; hasIban: boolean }) {
  const [state, action, pending] = useActionState(activationAction.bind(null, !active), { error: null } as ActivationState);
  return (
    <form action={action} className="card stack" data-testid="activation">
      {active ? (
        <>
          <p><strong>Relances actives</strong>{since ? ` depuis le ${since}` : ''}.</p>
          <button type="submit" className="secondary" disabled={pending}>Désactiver les relances automatiques</button>
        </>
      ) : (
        <>
          <p>Les relances automatiques ne sont pas activées : aucun message ne part tant que vous ne les activez pas.</p>
          {!hasIban && <p className="callout">Ajoutez d&apos;abord votre IBAN dans les <Link href="/reglages">réglages</Link> : il est indiqué dans chaque relance.</p>}
          <label className="row"><input type="checkbox" name="reviewed" /> J&apos;ai relu ces modèles</label>
          <button type="submit" disabled={pending}>Activer les relances automatiques</button>
        </>
      )}
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}
