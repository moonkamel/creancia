'use client';

import { useActionState, useState, useTransition } from 'react';
import type { CompanyInfo } from '@/server/sirene';
import { createOrganisation, lookupSirenAction } from './actions';

export function Onboarding() {
  const [siren, setSiren] = useState('');
  const [company, setCompany] = useState<CompanyInfo | null>(null);
  const [step, setStep] = useState<'siren' | 'details'>('siren');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, submit, submitting] = useActionState(createOrganisation, null);

  function rechercher(e: React.FormEvent) {
    e.preventDefault();
    setLookupError(null);
    startTransition(async () => {
      const res = await lookupSirenAction(siren);
      if (!res.ok) return setLookupError(res.error);
      setCompany(res.company);
      setStep('details');
    });
  }

  if (step === 'siren') {
    return (
      <section className="card narrow">
        <p className="muted">Étape 1 sur 2</p>
        <h1>Votre entreprise</h1>
        <form onSubmit={rechercher} className="stack">
          <label htmlFor="siren">Numéro SIREN</label>
          <input id="siren" inputMode="numeric" value={siren} onChange={(e) => setSiren(e.target.value)} required />
          {lookupError && <p role="alert" className="error">{lookupError}</p>}
          <button type="submit" disabled={pending}>Continuer</button>
        </form>
      </section>
    );
  }

  const needsConfirmation = !company || company.commercant === 'A_CONFIRMER';
  return (
    <section className="card narrow">
      <p className="muted">Étape 2 sur 2</p>
      <h1>{company ? company.name : 'Quelques informations'}</h1>
      {!company && <p>Nous n'avons pas pu retrouver votre entreprise automatiquement : complétez ces champs.</p>}
      <form action={submit} className="stack">
        <input type="hidden" name="siren" value={siren.replace(/\s/g, '')} />
        <input type="hidden" name="legalCategory" value={company?.legalCategory ?? ''} />
        {company ? (
          <>
            <input type="hidden" name="name" value={company.name} />
            <input type="hidden" name="address" value={company.address} />
            <p className="muted">{company.address}</p>
          </>
        ) : (
          <>
            <label htmlFor="name">Nom de l'entreprise</label>
            <input id="name" name="name" required />
            <label htmlFor="address">Adresse</label>
            <input id="address" name="address" />
          </>
        )}

        {needsConfirmation ? (
          <fieldset>
            <legend>Votre entreprise est-elle commerçante (inscrite au registre du commerce) ?</legend>
            <label><input type="radio" name="commercant" value="OUI" required /> Oui, elle est commerçante</label>
            <label><input type="radio" name="commercant" value="NON" /> Non</label>
            <label><input type="radio" name="commercant" value="A_CONFIRMER" /> Je ne sais pas</label>
          </fieldset>
        ) : (
          <input type="hidden" name="commercant" value={company.commercant} />
        )}

        <label htmlFor="paymentTermsDays">Délai de paiement habituel (jours)</label>
        <input id="paymentTermsDays" name="paymentTermsDays" type="number" min={0} max={60} defaultValue={30} />
        <label htmlFor="contractRatePct">Taux de pénalité prévu dans vos conditions de vente (facultatif, en %)</label>
        <input id="contractRatePct" name="contractRatePct" type="number" step="0.01" min={0} />

        <fieldset>
          <legend>Le ton de vos relances</legend>
          <label><input type="radio" name="tone" value="CORDIAL" defaultChecked /> Cordial</label>
          <label><input type="radio" name="tone" value="NEUTRE" /> Neutre</label>
          <label><input type="radio" name="tone" value="FERME" /> Ferme</label>
        </fieldset>

        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" disabled={submitting}>Activer Créancia</button>
      </form>
    </section>
  );
}
