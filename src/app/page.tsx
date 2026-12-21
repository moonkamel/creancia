import { requireOrganisation } from '@/server/session';

export default async function Home() {
  const { organisation } = await requireOrganisation();
  return (
    <section>
      <p className="muted">{organisation.name}</p>
      <h1>Tableau de bord</h1>
    </section>
  );
}
