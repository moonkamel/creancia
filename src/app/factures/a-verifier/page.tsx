import Link from 'next/link';
import type { ReadInvoice } from '@/domain/draft';
import { Money } from '@/components/Money';
import { listDrafts } from '@/server/invoices/drafts';
import { requireOrganisation } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Factures à vérifier — Créancia' };

export default async function DraftsPage() {
  const { organisation } = await requireOrganisation();
  const drafts = await listDrafts(organisation.id);
  return (
    <section className="stack">
      <h1>Factures à vérifier ({drafts.length})</h1>
      <p className="muted">Lues automatiquement. Aucune n&apos;est relancée avant votre confirmation.</p>
      {drafts.length === 0 ? (
        <div className="card stack">
          <p>Rien à vérifier.</p>
          <Link href="/import">Déposer des factures</Link>
        </div>
      ) : (
        <ul className="invoice-list">
          {drafts.map((d) => {
            const read = d.read as unknown as ReadInvoice | null;
            return (
              <li key={d.id} className="card invoice-row" data-testid="a-verifier">
                <div className="invoice-main">
                  <Link href={`/factures/a-verifier/${d.id}`} className="break-anywhere">
                    <strong>{read?.buyerName ?? d.originalName}</strong>
                    {read?.number ? ` · ${read.number}` : ''}
                  </Link>
                  <span className="muted break-anywhere">
                    {d.source === 'EMAIL' ? `Reçue par e-mail${d.senderEmail ? ` de ${d.senderEmail}` : ''}` : 'Déposée'}
                    {d.senderKnown ? '' : ' (expéditeur inconnu)'}
                  </span>
                </div>
                <div className="invoice-meta">
                  {read?.amountTtc != null && <Money cents={read.amountTtc} />}
                  {d.status === 'RECUE' && <span className="muted">Lecture en cours</span>}
                  {d.status === 'A_VERIFIER' && !read && <span className="muted">À compléter</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
