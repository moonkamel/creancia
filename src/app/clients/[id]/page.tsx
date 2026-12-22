import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { Money } from '@/components/Money';
import { todayParis } from '@/domain/dates';
import { can } from '@/domain/roles';
import { formatDate } from '@/lib/format';
import { prisma } from '@/server/db';
import { getDashboard, STAGE_LABELS } from '@/server/invoice-view';
import { requireOrganisation } from '@/server/session';
import { ContactForm } from './ContactForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Client — Créancia' };

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { organisation, role } = await requireOrganisation();
  const client = await prisma.client.findFirst({ where: { id, organisationId: organisation.id } });
  if (!client) notFound();
  const invoices = (await getDashboard(organisation.id, todayParis())).invoices.filter((v) => v.clientId === id);
  return (
    <section className="page reading">
      <Link className="back" href="/"><Icon name="back" size={18} /> Tableau de bord</Link>
      <header className="stack-tight">
        <h1>{client.name}</h1>
        {client.siren && <p className="muted">SIREN {client.siren}</p>}
      </header>
      {client.collectiveProcedurePublishedAt && (
        <p className="panel-bad error">En procédure collective depuis la publication du {formatDate(client.collectiveProcedurePublishedAt)} : déclarez votre créance au mandataire judiciaire.</p>
      )}
      <div className="card stack">
        <h2>Coordonnées</h2>
        <fieldset className="readonly" disabled={!can(role, 'suivre')}>
          <ContactForm clientId={id} values={{ email: client.email ?? '', phone: client.phone ?? '', street: client.street, postalCode: client.postalCode, city: client.city }} />
        </fieldset>
      </div>
      <h2>Factures</h2>
      <ul className="list">
        {invoices.map((v) => (
          <li key={v.id}>
            <Link className="item" href={`/factures/${v.id}`}>
              <span><span className="item-title">{v.number}</span><br /><span className="muted small">Échéance le {formatDate(v.dueDate)}</span></span>
              <span className="item-side"><Money cents={v.outstanding > 0 ? v.outstanding : v.amountTtc} /><span className={`chip stage-${v.stage}`}>{STAGE_LABELS[v.stage]}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
