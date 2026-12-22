'use client';

import { useActionState } from 'react';
import { linkAction, type LinkAction, type LinkState } from './actions';

const LABELS: Record<LinkAction, string> = {
  approve: "Approuver l'envoi",
  refuse: 'Ne pas envoyer',
  paid: 'Cette facture est déjà payée',
  pause: 'Mettre les relances en pause',
};

const initial: LinkState = { done: null, error: null };

export function LinkActions({ token, actions }: { token: string; actions: LinkAction[] }) {
  const [state, run, pending] = useActionState(
    async (prev: LinkState, formData: FormData) => linkAction(token, String(formData.get('action')) as LinkAction, prev),
    initial,
  );
  if (state.done) return <p role="status" className="callout">{state.done}</p>;
  return (
    <form action={run} className="stack">
      {actions.map((a) => (
        <button key={a} type="submit" name="action" value={a} disabled={pending} className={a === 'approve' ? '' : 'secondary'}>
          {LABELS[a]}
        </button>
      ))}
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}
