import { requireOrganisation } from '@/server/session';
import { Importer } from './Importer';
import { PdfDrop } from './PdfDrop';

export const metadata = { title: 'Importer des factures — Créancia' };

export default async function ImportPage() {
  await requireOrganisation();
  return (
    <section className="stack">
      <h1>Importer des factures</h1>
      <div className="card stack">
        <h2>Déposer des factures (PDF ou photo)</h2>
        <p>Créancia les lit, vous vérifiez et confirmez. Aucune relance ne part avant.</p>
        <PdfDrop />
      </div>
      <div className="card stack">
        <h2>Importer un tableau (Excel ou CSV)</h2>
        <p>Déposez un tableau Excel ou CSV, par exemple un export de votre logiciel de facturation.</p>
        <Importer />
      </div>
    </section>
  );
}
