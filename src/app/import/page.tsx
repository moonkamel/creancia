import { requireOrganisation } from '@/server/session';
import { Importer } from './Importer';

export const metadata = { title: 'Importer des factures — Créancia' };

export default async function ImportPage() {
  await requireOrganisation();
  return (
    <section className="card">
      <h1>Importer des factures</h1>
      <p>Déposez un tableau Excel ou CSV, par exemple un export de votre logiciel de facturation.</p>
      <Importer />
    </section>
  );
}
