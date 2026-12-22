'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { Company } from '@/components/Company';
import { useKeptForm } from '@/components/useKeptForm';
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

const whenOf = (days: number) =>
  days === 0 ? "le jour de l'échéance" : `${Math.abs(days)} jour${Math.abs(days) > 1 ? 's' : ''} ${days < 0 ? 'avant' : 'après'} l'échéance`;

export function StepsForm({ orgId, steps }: { orgId: string; steps: StepView[] }) {
  const [state, form, pending] = useKeptForm(saveStepsAction, { errors: {} } as StepsState);
  return (
    <form
      {...form}
      className="stack"
      // Un champ invalide dans un bloc replié bloquerait l'envoi sans rien montrer : on ouvre le bloc.
      onInvalidCapture={(e) => (e.target as HTMLElement).closest('details')?.setAttribute('open', '')}
    >
      <Company id={orgId} />
      {steps.map((s) => {
        const errors = state.errors[s.kind] ?? [];
        return (
          <fieldset key={s.kind} className="card" data-testid={`step-${s.kind}`} aria-label={STEP_LABELS[s.kind]}>
            <div className="step-head">
              <div>
                <h2>{STEP_LABELS[s.kind]}</h2>
                <p className="muted small">Part {whenOf(s.offsetDays)}</p>
              </div>
              <input type="checkbox" className="switch" name={`${s.kind}.enabled`} defaultChecked={s.enabled} aria-label={`Étape active : ${STEP_LABELS[s.kind]}`} />
            </div>
            <details>
              <summary>Lire le message</summary>
              <pre className="message-text">{s.preview}</pre>
            </details>
            <details open={errors.length > 0}>
              <summary>Modifier le modèle</summary>
              <div className="stack">
                <div className="field">
                  <label htmlFor={`${s.kind}.offset`}>Jours après l&apos;échéance (négatif : avant)</label>
                  <input id={`${s.kind}.offset`} name={`${s.kind}.offset`} inputMode="numeric" defaultValue={s.offsetDays} required />
                </div>
                <div className="field">
                  <label htmlFor={`${s.kind}.subject`}>Objet</label>
                  <input id={`${s.kind}.subject`} name={`${s.kind}.subject`} defaultValue={s.subjectTemplate} required />
                </div>
                <div className="field">
                  <label htmlFor={`${s.kind}.body`}>Texte (l&apos;IA l&apos;adapte au ton et au contexte, sans en changer le sens)</label>
                  <textarea id={`${s.kind}.body`} name={`${s.kind}.body`} rows={8} defaultValue={s.bodyTemplate} required />
                  <p className="muted">Champs possibles : {'{client}'}, {'{entreprise}'}, {'{facture}'}. Les montants, l&apos;IBAN et les mentions légales sont ajoutés automatiquement.</p>
                </div>
              </div>
            </details>
            {errors.map((e) => <p key={e} role="alert" className="error">{e}</p>)}
          </fieldset>
        );
      })}
      {state.error && <p role="alert" className="error">{state.error}</p>}
      {state.ok && <p role="status">Modèles enregistrés.</p>}
      <div><button type="submit" disabled={pending} aria-busy={pending}>Enregistrer les modèles</button></div>
    </form>
  );
}

export function ActivationForm({ orgId, decide, active, since, hasIban }: { orgId: string; decide: boolean; active: boolean; since: string | null; hasIban: boolean }) {
  const [state, action, pending] = useActionState(activationAction.bind(null, !active), { error: null } as ActivationState);
  return (
    <form action={action} className={active ? 'card stack' : 'card stack todo'} data-testid="activation">
      <Company id={orgId} />
      {active ? (
        <>
          <p><strong>Relances actives</strong>{since ? ` depuis le ${since}` : ''}.</p>
          <button type="submit" className="secondary" disabled={pending}>Désactiver les relances automatiques</button>
        </>
      ) : (
        <>
          <p>Les relances automatiques ne sont pas activées : aucun message ne part{decide ? ' tant que vous ne les activez pas' : ''}.</p>
          {decide && !hasIban && <p className="callout">Ajoutez d&apos;abord votre IBAN dans les <Link href="/reglages">réglages</Link> : il est indiqué dans chaque relance.</p>}
          <label className="check"><input type="checkbox" name="reviewed" /> <span>J&apos;ai relu ces modèles</span></label>
          <button type="submit" disabled={pending} aria-busy={pending}>Activer les relances automatiques</button>
        </>
      )}
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}
