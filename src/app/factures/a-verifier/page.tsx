import Link from 'next/link';
import { todayParis } from '@/domain/dates';
import type { ReadInvoice } from '@/domain/draft';
import { Icon } from '@/components/Icon';
import { Money } from '@/components/Money';
import { Submit } from '@/components/Submit';
import { formatDate } from '@/lib/format';
import { listDrafts } from '@/server/invoices/drafts';
import { listInboundProblems } from '@/server/invoices/inbound';
import { requireOrganisation } from '@/server/session';
import { dismissInboundProblemAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Factures à vérifier — Créancia' };

export default async function DraftsPage() {
  const { organisation } = await requireOrganisation('suivre');
  const [drafts, problems] = await Promise.all([listDrafts(organisation.id), listInboundProblems(organisation.id)]);
  return (
    <section className="page reading">
      <header className="stack-tight">
        <h1>Factures à vérifier ({drafts.length})</h1>
        <p className="muted">Lues automatiquement. Aucune n&apos;est relancée avant votre confirmation.</p>
      </header>
      {problems.map((p) => (
        <div key={p.id} className="callout stack" data-testid="email-non-pris">
          <p className="break-anywhere"><strong>E-mail {p.subject ? `« ${p.subject} »` : 'sans objet'} de {p.sender}, reçu le {formatDate(todayParis(p.receivedAt))}</strong></p>
          <p className="message-text">{p.problem}</p>
          <div className="row">
            <Link className="button" href="/import">Déposer ces factures</Link>
            <form action={dismissInboundProblemAction.bind(null, p.id)}><Submit className="secondary">C&apos;est noté</Submit></form>
          </div>
        </div>
      ))}
      {drafts.length === 0 ? (
        <div className="card empty">
          <Icon name="check" size={40} />
          <p>Rien à vérifier.</p>
          <Link className="button" href="/import">Déposer des factures</Link>
        </div>
      ) : (
        <ul className="list">
          {drafts.map((d) => {
            const read = d.read as unknown as ReadInvoice | null;
            return (
              <li key={d.id} data-testid="a-verifier">
                <Link className="item with-icon" href={`/factures/a-verifier/${d.id}`}>
                  <span className="badge"><Icon name={d.source === 'EMAIL' ? 'mail' : 'file'} /></span>
                  <span className="stack-tight">
                    <span className="item-title">{read?.buyerName ?? d.originalName}{read?.number ? ` · ${read.number}` : ''}</span>
                    <span className="muted small break-anywhere">
                      {d.source === 'EMAIL' ? `Reçue par e-mail${d.senderEmail ? ` de ${d.senderEmail}` : ''}` : 'Déposée'}
                      {d.senderKnown ? '' : ' (expéditeur inconnu)'}
                    </span>
                  </span>
                  <span className="item-side">
                    {read?.amountTtc != null && <Money cents={read.amountTtc} />}
                    {d.status === 'RECUE' && <span className="chip">Lecture en cours</span>}
                    {d.status === 'A_VERIFIER' && !read && <span className="chip stage-EN_RETARD">À compléter</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
