import Link from 'next/link';
import { notFound } from 'next/navigation';
import { todayParis } from '@/domain/dates';
import { Money } from '@/components/Money';
import { getDossierPreview } from '@/server/procedure/service';
import { requireOrganisation } from '@/server/session';
import { sendDossierAction } from './actions';

export const dynamic = 'force-dynamic';

export default async function DossierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ erreur?: string }>;
}) {
  const { id } = await params;
  const { erreur } = await searchParams;
  const { organisation } = await requireOrganisation();
  const preview = await getDossierPreview(organisation.id, id, todayParis()).catch(() => null);
  if (!preview) notFound();
  const { assessment, view, bailiff, entries } = preview;
  const total = view.charges ? view.charges.totalDue : view.outstanding;

  return (
    <section className="stack" data-testid="dossier">
      <Link href={`/factures/${id}`}>← Facture {view.number}</Link>
      <h1>Dossier pour le commissaire de justice</h1>
      <p>
        {view.clientName}, facture {view.number} : <strong><Money cents={total} /></strong> réclamés.
      </p>
      <p className="muted">{view.routing.reason}</p>

      {erreur && <p role="alert" className="error">{erreur.slice(0, 500)}</p>}

      {assessment.blockers.length > 0 && (
        <div className="card stack">
          <h2>À régler avant l&apos;envoi</h2>
          <ul className="error" data-testid="blocages">
            {assessment.blockers.map((b) => <li key={b}>{b}</li>)}
          </ul>
        </div>
      )}
      {assessment.warnings.length > 0 && (
        <div className="callout stack">
          <h2>À savoir</h2>
          <ul data-testid="avertissements">
            {assessment.warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </div>
      )}

      <div className="card stack">
        <h2>Destinataire</h2>
        {bailiff ? (
          <p>{bailiff.name}, {bailiff.office}</p>
        ) : (
          <p>
            Aucun commissaire de justice choisi : <Link href="/reglages">choisissez-le dans les réglages</Link>.
          </p>
        )}
      </div>

      <div className="card stack">
        <h2>Contenu du dossier</h2>
        <ol className="muted">
          {entries.map((e) => <li key={e.fileName}>{e.label} <span className="break-anywhere">({e.fileName})</span></li>)}
        </ol>
        <form method="post" action={`/factures/${id}/dossier/archive`}>
          <button type="submit" className="secondary">Télécharger le dossier pour le relire</button>
        </form>
      </div>

      {assessment.ready && bailiff && (
        <form action={sendDossierAction.bind(null, id)} className="card stack">
          <label className="row">
            <input type="checkbox" name="confirm" value="oui" required /> J&apos;ai relu le dossier et je confirme l&apos;envoi
          </label>
          <p className="muted">Les relances automatiques s&apos;arrêteront sur cette facture.</p>
          <button type="submit">Envoyer le dossier à {bailiff.name}</button>
        </form>
      )}
    </section>
  );
}
