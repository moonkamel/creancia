import { CopyField } from './CopyField';

/** Adresse à mettre en copie pour que les factures arrivent toutes seules. */
export function InboundAddress({ address }: { address: string }) {
  return (
    <>
      <p>Mettez cette adresse en copie quand vous envoyez une facture : nous la préparons, vous n&apos;avez plus qu&apos;à confirmer.</p>
      <CopyField value={address} label="Votre adresse de réception des factures" button="Copier" done="Adresse copiée" />
    </>
  );
}
