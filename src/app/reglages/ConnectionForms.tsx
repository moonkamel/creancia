'use client';

import { useActionState } from 'react';
import { Company } from '@/components/Company';
import { useKeptForm } from '@/components/useKeptForm';
import { INVITABLE_ROLES, ROLE_HELP, ROLE_LABELS } from '@/domain/roles';
import { connectInvoicingAction, connectLettersAction, inviteAction, syncInvoicingAction, type FormState } from './actions';

const initial: FormState = { error: null };

function Feedback({ state }: { state: FormState }) {
  if (state.error) return <p role="alert" className="error">{state.error}</p>;
  return state.ok ? <p role="status">{state.ok}</p> : null;
}

const SECRETS = {
  facturation: { action: connectInvoicingAction, id: 'token-facturation', label: "Jeton d'accès Pennylane", button: 'Connecter Pennylane', busy: 'Lecture de vos factures…' },
  courrier: { action: connectLettersAction, id: 'token-courrier', label: 'Clé d’API MySendingBox', button: 'Enregistrer la clé', busy: 'Vérification…' },
};

/** Jeton ou clé confié par l'entreprise : jamais réaffiché. */
export function SecretForm({ kind, orgId }: { kind: keyof typeof SECRETS; orgId: string }) {
  const s = SECRETS[kind];
  const [state, action, pending] = useActionState(s.action, initial);
  return (
    <form action={action} className="stack">
      <Company id={orgId} />
      <div className="field">
        <label htmlFor={s.id}>{s.label}</label>
        <input id={s.id} name="token" type="password" autoComplete="off" required />
      </div>
      <Feedback state={state} />
      <div><button type="submit" disabled={pending} aria-busy={pending}>{pending ? s.busy : s.button}</button></div>
    </form>
  );
}

export function SyncNow({ orgId }: { orgId: string }) {
  const [state, action, pending] = useActionState(syncInvoicingAction, initial);
  return (
    <form action={action} className="stack">
      <Company id={orgId} />
      <Feedback state={state} />
      <div><button type="submit" className="secondary" disabled={pending} aria-busy={pending}>Lire maintenant</button></div>
    </form>
  );
}

export function InviteForm({ orgId }: { orgId: string }) {
  const [state, form, pending] = useKeptForm(inviteAction, initial);
  return (
    <form {...form} className="stack">
      <Company id={orgId} />
      <div className="field">
        <label htmlFor="invite-email">E-mail de la personne à inviter</label>
        <input id="invite-email" name="email" type="email" required />
      </div>
      <fieldset>
        <legend>Son rôle</legend>
        {INVITABLE_ROLES.map((r, i) => (
          <label key={r} className="check">
            <input type="radio" name="role" value={r} defaultChecked={i === 0} />
            <span><strong>{ROLE_LABELS[r]}</strong><br /><span className="muted small">{ROLE_HELP[r]}</span></span>
          </label>
        ))}
      </fieldset>
      <Feedback state={state} />
      <div><button type="submit" disabled={pending} aria-busy={pending}>Envoyer l&apos;invitation</button></div>
    </form>
  );
}
