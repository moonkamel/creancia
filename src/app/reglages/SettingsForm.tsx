'use client';

import { Company } from '@/components/Company';
import { useKeptForm } from '@/components/useKeptForm';
import { Section } from '@/components/Section';
import { saveSettingsAction, type SettingsState } from './actions';

export interface SettingsValues {
  iban: string;
  bic: string;
  signature: string;
  replyToEmail: string;
  threshold: string;
  tone: string;
  planMaxInstallments: string;
}

const initial: SettingsState = { error: null };

export function SettingsForm({ orgId, values }: { orgId: string; values: SettingsValues }) {
  const [state, form, pending] = useKeptForm(saveSettingsAction, initial);
  const err = (field: string) => (state.field === field && state.error ? <p role="alert" className="error">{state.error}</p> : null);
  return (
    <form {...form} className="page">
      <Company id={orgId} />
      <Section title="Recevoir vos paiements">
        <div className="field">
          <label htmlFor="iban">IBAN (indiqué dans les relances pour le virement)</label>
          <input id="iban" name="iban" defaultValue={values.iban} autoComplete="off" />
          {err('iban')}
        </div>
        <div className="field">
          <label htmlFor="bic">BIC (facultatif)</label>
          <input id="bic" name="bic" defaultValue={values.bic} autoComplete="off" />
          {err('bic')}
        </div>
        <div className="field">
          <label htmlFor="planMaxInstallments">Échéancier proposé par un client : nombre de mensualités accepté sans votre accord (0 à 6)</label>
          <input id="planMaxInstallments" name="planMaxInstallments" type="number" min={0} max={6} defaultValue={values.planMaxInstallments} required />
          {err('planMaxInstallments')}
        </div>
      </Section>
      <Section title="Vos relances">
        <div className="field">
          <label htmlFor="tone">Ton des relances</label>
          <select id="tone" name="tone" defaultValue={values.tone}>
            <option value="CORDIAL">Cordial</option>
            <option value="NEUTRE">Neutre</option>
            <option value="FERME">Ferme</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="signature">Signature des relances</label>
          <textarea id="signature" name="signature" rows={2} defaultValue={values.signature} placeholder="Marie Martin, gérante" />
        </div>
        <div className="field">
          <label htmlFor="replyToEmail">Adresse où vos clients vous répondent</label>
          <input id="replyToEmail" name="replyToEmail" type="email" defaultValue={values.replyToEmail} placeholder="Par défaut, votre adresse de connexion" />
          {err('replyToEmail')}
        </div>
        <div className="field">
          <label htmlFor="threshold">Au-delà de ce montant (€), chaque relance vous est soumise avant envoi</label>
          <input id="threshold" name="threshold" inputMode="decimal" defaultValue={values.threshold} required />
          {err('approvalThresholdCents')}
        </div>
        {state.error && !state.field && <p role="alert" className="error">{state.error}</p>}
        {state.ok && <p role="status">Réglages enregistrés.</p>}
        <div><button type="submit" disabled={pending} aria-busy={pending}>Enregistrer</button></div>
      </Section>
    </form>
  );
}
