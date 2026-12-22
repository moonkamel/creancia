import type { Metadata } from 'next';
import { formatEuros, frDate } from '@/domain/compose';
import { todayParis } from '@/domain/dates';
import { prisma } from '@/server/db';
import { getInvoiceView } from '@/server/invoice-view';
import { verifyDossierToken } from '@/server/tokens';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Dossier de recouvrement — Créancia', robots: { index: false, follow: false } };

/** Page du commissaire de justice : lecture seule ; le téléchargement passe par un POST. */
export default async function DossierLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const v = verifyDossierToken(token);
  const p = 'error' in v ? null : await prisma.procedure.findUnique({ where: { id: v.procedureId }, include: { invoice: { include: { client: true, organisation: true } } } });
  if (!p) {
    return (
      <section className="card narrow stack">
        <h1>Dossier de recouvrement</h1>
        <p>Ce lien n&apos;est plus valable. Demandez un nouveau lien à votre client.</p>
      </section>
    );
  }
  if (p.status === 'REGLEE' || p.status === 'ABANDONNEE') {
    return (
      <section className="card narrow stack">
        <h1>Dossier de recouvrement</h1>
        <p>Ce dossier est clos : {p.status === 'REGLEE' ? 'la facture est réglée' : 'votre client a mis fin à la procédure'}.</p>
      </section>
    );
  }
  const view = await getInvoiceView(p.organisationId, p.invoiceId, todayParis(p.sentAt));
  const total = view.charges ? view.charges.totalDue : view.outstanding;
  return (
    <section className="card narrow stack" data-testid="dossier-commissaire">
      <h1>Dossier de recouvrement</h1>
      <p>
        <strong>{p.invoice.organisation.name}</strong> contre <strong>{p.invoice.client.name}</strong>
      </p>
      <p>
        Facture {p.invoice.number}, échue le {frDate(p.invoice.dueDate)} : <span className="nowrap">{formatEuros(total)}</span> réclamés.
      </p>
      <p>Transmis le {frDate(todayParis(p.sentAt))}.</p>
      <form method="post" action={`/k/${token}/archive`}>
        <button type="submit">Télécharger le dossier (ZIP)</button>
      </form>
    </section>
  );
}
