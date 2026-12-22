import Link from 'next/link';
import { notFound } from 'next/navigation';
import { todayParis } from '@/domain/dates';
import { can } from '@/domain/roles';
import { Icon } from '@/components/Icon';
import { Submit } from '@/components/Submit';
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
  searchParams: Promise<{ erreur?: string; commissaire?: string }>;
}) {
  const { id } = await params;
  const { erreur, commissaire } = await searchParams;
  const { organisation, role } = await requireOrganisation();
  const preview = await getDossierPreview(organisation.id, id, todayParis(), commissaire || undefined);
  if (!preview) notFound();
  const { assessment, view, bailiff, bailiffs, entries } = preview;
  const total = view.charges ? view.charges.totalDue : view.outstanding;

  return (
    <section className="page reading" data-testid="dossier">
      <Link className="back" href={`/factures/${id}`}><Icon name="back" size={18} /> Facture {view.number}</Link>
      <header className="stack-tight">
        <h1>Dossier pour le commissaire de justice</h1>
        <p>
          {view.clientName}, facture {view.number} : <strong><Money cents={total} /></strong> réclamés.
        </p>
        <p className="muted">{view.routing.reason}</p>
      </header>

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
            Aucun commissaire de justice choisi{can(role, 'decider') ? <> : <Link href="/reglages">choisissez-le dans les réglages</Link>.</> : '.'}
          </p>
        )}
        {view.routing.procedure === 'L126' && (
          <p className="muted">
            Pour cette procédure, il doit exercer dans le ressort de la cour d&apos;appel où se trouve votre client. Vérifiez-le avant l&apos;envoi.
          </p>
        )}
        {bailiffs.some((b) => b.id !== bailiff?.id) && (
          <details>
            <summary>Choisir un autre commissaire pour ce dossier</summary>
            <form method="get" className="stack">
              <label>
                Commissaire de justice
                <select name="commissaire" defaultValue={bailiff?.id}>
                  {bailiffs.map((b) => <option key={b.id} value={b.id}>{b.name}, {b.office}</option>)}
                </select>
              </label>
              <div><button type="submit" className="secondary">Choisir ce commissaire</button></div>
            </form>
          </details>
        )}
      </div>

      <div className="card stack">
        <h2>Contenu du dossier</h2>
        <ol className="muted">
          {entries.map((e) => <li key={e.fileName}>{e.label} <span className="break-anywhere">({e.fileName})</span></li>)}
        </ol>
        <form method="post" action={`/factures/${id}/dossier/archive`}>
          <input type="hidden" name="commissaire" value={bailiff?.id ?? ''} />
          <button type="submit" className="secondary">Télécharger le dossier pour le relire</button>
        </form>
      </div>

      {!can(role, 'decider') && <p className="muted">Seul le dirigeant peut transmettre ce dossier.</p>}
      {can(role, 'decider') && assessment.ready && bailiff && (
        <form action={sendDossierAction.bind(null, id)} className="card stack todo">
          <input type="hidden" name="commissaire" value={bailiff.id} />
          <label className="check">
            <input type="checkbox" name="confirm" value="oui" required /> <span>J&apos;ai relu le dossier et je confirme l&apos;envoi</span>
          </label>
          <p className="muted">Les relances automatiques s&apos;arrêteront sur cette facture.</p>
          <Submit>Envoyer le dossier à {bailiff.name}</Submit>
        </form>
      )}
    </section>
  );
}
