import { requireOrganisation } from '@/server/session';
import { Importer } from './Importer';

export const metadata = { title: 'Importer des factures — Créancia' };

export default async function ImportPage() {
  await requireOrganisation();
  return (
    <section className="card">
      <h1>Importer des factures</h1>
      <p>Déposez un fichier CSV exporté depuis votre logiciel de facturation ou Excel.</p>
      <Importer />
    </section>
  );
}
