import { InboundAddress } from '@/components/InboundAddress';
import { ensureInboundAddress } from '@/server/invoices/inbound';
import { requireOrganisation } from '@/server/session';
import { Importer } from './Importer';
import { PdfDrop } from './PdfDrop';

export const metadata = { title: 'Importer des factures — Créancia' };

export default async function ImportPage() {
  const { organisation, companies } = await requireOrganisation('suivre');
  const address = await ensureInboundAddress(organisation.id);
  return (
    <section className="page">
      <header className="stack-tight">
        <h1>Importer des factures</h1>
        {companies.length > 1 && <p>Pour <strong>{organisation.name}</strong></p>}
      </header>
      <div className="columns">
      <div className="card stack">
        <h2>Déposer des factures (PDF ou photo)</h2>
        <p className="muted">Créancia les lit, vous vérifiez et confirmez. Aucune relance ne part avant.</p>
        <PdfDrop orgId={organisation.id} />
      </div>
      {address && (
        <div className="card stack">
          <h2>Recevoir vos factures par e-mail</h2>
          <InboundAddress address={address} />
        </div>
      )}
      </div>
      <div className="card stack">
        <h2>Importer un tableau (Excel ou CSV)</h2>
        <p className="muted">Déposez un tableau Excel ou CSV, par exemple un export de votre logiciel de facturation.</p>
        <Importer orgId={organisation.id} />
      </div>
    </section>
  );
}
