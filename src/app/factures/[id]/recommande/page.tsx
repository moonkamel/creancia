import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { Money } from '@/components/Money';
import { Submit } from '@/components/Submit';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import { prisma } from '@/server/db';
import { activeLetter, draftLetter, letterQuote } from '@/server/letters/letters';
import { staleSources } from '@/server/payments/freshness';
import { requireOrganisation } from '@/server/session';
import { ContactForm } from '../../../clients/[id]/ContactForm';
import { AddressForm } from './AddressForm';
import { sendLetterAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Mise en demeure en recommandé — Créancia' };

async function Order({ orgId, invoiceId, pages, digest }: { orgId: string; invoiceId: string; pages: number; digest: string }) {
  let quote;
  try {
    quote = await letterQuote(orgId, pages);
  } catch {
    return <p role="alert" className="error">MySendingBox ne répond pas : le prix ne peut pas être affiché, rien ne peut partir. Réessayez dans quelques minutes.</p>;
  }
  if (!quote) {
    return (
      <div className="card stack">
        <h2>La poster</h2>
        <p>Téléchargez la lettre, signez-la et envoyez-la en recommandé avec avis de réception. Ajoutez ensuite la preuve de dépôt et l&apos;avis au dossier de la facture.</p>
        <p className="muted small">Pour la faire imprimer et poster sans vous déplacer, <Link href="/reglages#courrier">connectez MySendingBox</Link>.</p>
      </div>
    );
  }
  return (
    <form action={sendLetterAction.bind(null, invoiceId, { ...quote, digest })} className="card stack todo">
      <h2>{quote.test ? 'Essayer sans rien poster' : 'Faire poster la lettre'}</h2>
      <p>
        Prix annoncé par MySendingBox : <strong><Money cents={quote.price} /></strong>, facturé sur votre compte chez eux. La TVA sur leur service peut s&apos;y ajouter.
        {quote.test && ' Votre clé est une clé d’essai : rien ne sera posté ni facturé.'}
      </p>
      <label className="check">
        <input type="checkbox" name="confirm" value="oui" required /> <span>J&apos;ai relu la lettre et l&apos;adresse, et je demande l&apos;envoi</span>
      </label>
      <div><Submit>{quote.test ? 'Lancer l’essai' : 'Envoyer le recommandé'}</Submit></div>
    </form>
  );
}

export default async function LetterPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ erreur?: string }> }) {
  const { id } = await params;
  const { erreur } = await searchParams;
  const { organisation } = await requireOrganisation('decider');
  const invoice = await prisma.invoice.findFirst({ where: { id, organisationId: organisation.id }, include: { client: true } });
  if (!invoice) notFound();
  const [draft, active, stale] = await Promise.all([draftLetter(organisation.id, id), activeLetter(id), staleSources(new Date()).then((m) => m.has(organisation.id))]);
  const { client } = invoice;
  return (
    <section className="page reading">
      <Link className="back" href={`/factures/${id}`}><Icon name="back" size={18} /> Facture {invoice.number}</Link>
      <header className="stack-tight">
        <h1>Mise en demeure en recommandé</h1>
        <p className="muted">Une lettre recommandée fixe la date de votre demande et compte dans un dossier. Elle n&apos;est pas obligatoire avant de saisir un commissaire de justice.</p>
      </header>
      {erreur && <p role="alert" className="error">{erreur.slice(0, 300)}</p>}
      {active && <p className="callout">Un recommandé est déjà parti pour cette facture.</p>}
      {!draft.ok && (
        <div className="card stack">
          <p className="callout">{draft.reason}</p>
          {draft.reason === BLOCK_LABELS.VIREMENT_A_CONFIRMER && <div><Link className="button" href="/virements">Répondre</Link></div>}
          {draft.fix === 'CLIENT' && <ContactForm clientId={client.id} values={{ email: client.email ?? '', phone: client.phone ?? '', street: client.street, postalCode: client.postalCode, city: client.city }} />}
          {draft.fix === 'ENTREPRISE' && <AddressForm orgId={organisation.id} address={organisation.address} />}
          {draft.fix === 'IBAN' && <div><Link className="button" href="/reglages">Ouvrir les réglages</Link></div>}
        </div>
      )}
      {draft.ok && (
        <>
          <div className="card stack">
            <h2>La lettre</h2>
            <pre className="message-text" data-testid="lettre">{draft.lines.map((l) => l.replace(/^# /, '')).join('\n')}</pre>
            <div><a className="button secondary" href={`/factures/${id}/recommande/lettre`}><Icon name="file" /> Télécharger la lettre (PDF)</a></div>
          </div>
          {stale && <p className="callout">Vos paiements n&apos;ont pas pu être relus récemment. Vérifiez sur votre compte que ce client n&apos;a pas payé avant d&apos;envoyer.</p>}
          {!active && <Order orgId={organisation.id} invoiceId={id} pages={draft.pages} digest={draft.digest} />}
        </>
      )}
    </section>
  );
}
