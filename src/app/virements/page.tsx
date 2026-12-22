import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { Money } from '@/components/Money';
import { Submit } from '@/components/Submit';
import { can } from '@/domain/roles';
import { formatDate } from '@/lib/format';
import { listTransfers } from '@/server/bank/sync';
import { requireOrganisation } from '@/server/session';
import { confirmTransferAction, dismissTransferAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Virements à confirmer — Créancia' };

const RESULTS: Record<string, string> = {
  note: 'Paiement enregistré sur la facture.',
  deja: 'Ce paiement était déjà noté : il n’a pas été compté deux fois.',
  perime: 'Cette question avait déjà reçu une réponse.',
};

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ resultat?: string }> }) {
  const { organisation, role } = await requireOrganisation();
  const transfers = await listTransfers(organisation.id);
  const result = RESULTS[(await searchParams).resultat ?? ''];
  return (
    <section className="page reading">
      <Link className="back" href="/"><Icon name="back" size={18} /> Tableau de bord</Link>
      <header className="stack-tight">
        <h1>Virements à confirmer</h1>
        <p className="muted">Tant que vous n&apos;avez pas répondu, les factures proposées ne sont pas relancées.</p>
      </header>
      {result && <p role="status">{result}</p>}
      {transfers.length === 0 && (
        <div className="card empty"><Icon name="check" size={40} /><p>Aucun virement à confirmer.</p></div>
      )}
      {transfers.map((t) => (
        <div key={t.id} className="card stack" data-testid="virement">
          <div className="row-between">
            <h2><Money cents={t.amount} /> reçus le {formatDate(t.date)}</h2>
            {t.left < t.amount && <span className="chip">Reste <Money cents={t.left} /></span>}
          </div>
          <p className="muted small break-anywhere">{t.label}</p>
          {t.candidates.length > 0 && <p>De quelle facture s&apos;agit-il ?</p>}
          <ul className="installments">
            {t.candidates.map((c) => (
              <li key={c.id} className="row-between">
                <span><Link href={`/factures/${c.id}`}>{c.clientName} · {c.number}</Link><br /><span className="muted small">Reste dû : <Money cents={c.outstanding} /></span>
                  {c.noted > 0 && <><br /><span className="small">Vous avez déjà noté <Money cents={c.noted} /> depuis ce virement. Si c&apos;est le même argent, ne le confirmez pas.</span></>}
                </span>
                {can(role, 'suivre') && (
                  <form action={confirmTransferAction.bind(null, t.id, c.id)}><Submit className="secondary">C&apos;est cette facture</Submit></form>
                )}
              </li>
            ))}
          </ul>
          {can(role, 'suivre') && <form action={dismissTransferAction.bind(null, t.id)}><Submit className="quiet">Aucune de ces factures</Submit></form>}
        </div>
      ))}
    </section>
  );
}
