import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { Submit } from '@/components/Submit';
import type { ReadInvoice } from '@/domain/draft';
import { countDrafts, getDraft } from '@/server/invoices/drafts';
import { requireOrganisation } from '@/server/session';
import { discardDraftAction, readDraftAction } from '../actions';
import { VerifyForm } from './VerifyForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Vérifier une facture — Créancia' };

export default async function VerifyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { organisation } = await requireOrganisation('suivre');
  const draft = await getDraft(organisation.id, id);
  if (!draft) notFound();
  if (draft.status === 'CONFIRMEE' && draft.invoiceId) redirect(`/factures/${draft.invoiceId}`);
  if (draft.status === 'CONFIRMEE' || draft.status === 'ECARTEE') redirect('/factures/a-verifier');
  const count = await countDrafts(organisation.id);
  const file = `/factures/a-verifier/${id}/fichier`;
  const unread = draft.status === 'RECUE' || (!draft.senderKnown && !draft.readBy);

  return (
    <section className="page">
      <Link className="back" href="/factures/a-verifier"><Icon name="back" size={18} /> Factures à vérifier ({count})</Link>
      <h1>Vérifier une facture</h1>
      {!draft.senderKnown && (
        <p className="callout break-anywhere">
          Reçue de {draft.senderEmail ?? 'une adresse inconnue'}, que nous ne connaissons pas. Vérifiez qu&apos;il s&apos;agit bien de votre facture.
        </p>
      )}
      {draft.readError && <p className="callout">{draft.readError}</p>}
      {unread && (
        <form action={readDraftAction.bind(null, id)} className="stack">
          {draft.status === 'RECUE' && <p>La lecture de ce document n&apos;est pas terminée. Si elle tarde, relancez-la.</p>}
          <div><Submit className="secondary">Lire cette facture</Submit></div>
        </form>
      )}
      {draft.status === 'RECUE' && (
        <form action={discardDraftAction.bind(null, id)}>
          <Submit className="quiet">Écarter ce document</Submit>
        </form>
      )}
      <div className="verify">
        <div className="stack">
          <a className="button secondary" href={file} target="_blank" rel="noopener"><Icon name="file" /> Ouvrir le document</a>
          {draft.mimeType === 'application/pdf' ? (
            <iframe src={file} title="Aperçu du document" className="doc-preview" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={file} alt="Aperçu du document" className="doc-preview" />
          )}
        </div>
        {draft.status === 'A_VERIFIER' && (
          <div className="card">
            <VerifyForm
              key={`${id}-${draft.readBy ?? ''}`}
              draftId={id}
              values={draft.values}
              checks={draft.checks}
              unconfirmed={(draft.read as unknown as ReadInvoice | null)?.unconfirmed ?? []}
              existing={draft.existing}
              knownClients={draft.knownClients}
            />
          </div>
        )}
      </div>
    </section>
  );
}
