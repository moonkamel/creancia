'use client';

import { Company } from '@/components/Company';
import { useKeptForm } from '@/components/useKeptForm';
import { saveAddressAction, type AddressState } from '../../../entreprise/actions';

export function AddressForm({ orgId, address }: { orgId: string; address: string }) {
  const [state, form, pending] = useKeptForm(saveAddressAction, { error: null } as AddressState);
  return (
    <form {...form} className="stack">
      <Company id={orgId} />
      <div className="field">
        <label htmlFor="org-address">Adresse de votre entreprise</label>
        <input id="org-address" name="address" defaultValue={address} placeholder="12 rue des Lilas, 35000 Rennes" required />
      </div>
      {state.error && <p role="alert" className="error">{state.error}</p>}
      <div><button type="submit" disabled={pending} aria-busy={pending}>Enregistrer l&apos;adresse</button></div>
    </form>
  );
}
