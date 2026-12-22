'use client';

import { useActionState } from 'react';
import { displayPhone } from '@/domain/phone';
import { saveContactAction, type ContactState } from './actions';

export interface ContactValues {
  email: string;
  phone: string;
  street: string;
  postalCode: string;
  city: string;
}

export function ContactForm({ clientId, values }: { clientId: string; values: ContactValues }) {
  const [state, action, pending] = useActionState(saveContactAction.bind(null, clientId), { error: null } as ContactState);
  const err = (field: ContactState['field']) => (state.error && state.field === field ? <p role="alert" className="error">{state.error}</p> : null);
  return (
    <form action={action} className="stack">
      <div className="field">
        <label htmlFor="c-email">E-mail pour les relances</label>
        <input id="c-email" name="email" type="email" defaultValue={values.email} />
        {err('email')}
      </div>
      <div className="field">
        <label htmlFor="c-phone">Mobile, pour les SMS (facultatif)</label>
        <input id="c-phone" name="phone" type="tel" defaultValue={values.phone && displayPhone(values.phone)} placeholder="06 12 34 56 78" />
        {err('phone')}
      </div>
      <div className="field">
        <label htmlFor="c-street">Rue, pour un recommandé (facultatif)</label>
        <input id="c-street" name="street" defaultValue={values.street} />
      </div>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="c-postal">Code postal</label>
          <input id="c-postal" name="postalCode" inputMode="numeric" maxLength={6} defaultValue={values.postalCode} />
        </div>
        <div className="field">
          <label htmlFor="c-city">Ville</label>
          <input id="c-city" name="city" defaultValue={values.city} />
        </div>
      </div>
      {err('address')}
      {err(undefined)}
      {state.ok && <p role="status">Coordonnées enregistrées.</p>}
      <div><button type="submit" disabled={pending} aria-busy={pending}>Enregistrer</button></div>
    </form>
  );
}
