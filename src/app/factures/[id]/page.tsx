import Link from 'next/link';
import { notFound } from 'next/navigation';
import { todayParis } from '@/domain/dates';
import { PROCEDURE_LEGAL_NOTES } from '@/domain/routing';
import { PROOF_LABELS, type ProofType } from '@/domain/proof';
import { Money } from '@/components/Money';
import { ProofDots } from '@/components/ProofDots';
import { formatDate } from '@/lib/format';
import { prisma } from '@/server/db';
import { findInvoiceView, STAGE_LABELS } from '@/server/invoice-view';
import { requireOrganisation } from '@/server/session';
import { confirmClientCommercantAction } from '../../clients/[id]/actions';
import { confirmOrganisationCommercantAction } from '../../entreprise/actions';
import { setContestedAction } from './actions';
import { PaymentForm, ProofForm } from './Forms';
import { Reminders } from './Reminders';
import { ClientSpaceLink, DisputeCard, PlanCard } from './DebtorBlocks';
import { allocate } from '@/server/debtor/view';
import { debtorLink } from '@/server/tokens';
import { getReminderStatus } from '@/server/reminders/status';
import { ProcedureBlock } from './ProcedureBlock';
import { disputeAfterSend } from '@/domain/dossier';

export const dynamic = 'force-dynamic';

const CHECKLIST: Array<{ label: string; types: ProofType[] }> = [
  { label: PROOF_LABELS.FACTURE, types: ['FACTURE'] },
  { label: 'Bon de commande, devis signé ou CGV acceptées', types: ['BON_COMMANDE', 'CGV'] },
  { label: PROOF_LABELS.PREUVE_LIVRAISON, types: ['PREUVE_LIVRAISON'] },
  { label: PROOF_LABELS.PREUVE_RECEPTION, types: ['PREUVE_RECEPTION'] },
];

export default async function FacturePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ echeancier?: string; procedure?: string; dossier?: string; renvoi?: string }>;
}) {
  const { id } = await params;
  const { echeancier: planError, procedure: procedureError, dossier, renvoi } = await searchParams;
  const { organisation } = await requireOrganisation();
  const asOf = todayParis();
  const view = await findInvoiceView(organisation.id, id, asOf);
  if (!view) notFound();
  const pieces = await prisma.proofPiece.findMany({ where: { invoiceId: id }, orderBy: { createdAt: 'asc' } });
  const present = new Set(pieces.map((p) => p.type));
  const legalNote = PROCEDURE_LEGAL_NOTES[view.routing.procedure];
  const reminders = await getReminderStatus(organisation.id, id, asOf);
  const invoiceRow = await prisma.invoice.findUniqueOrThrow({ where: { id }, select: { remindersPaused: true } });
  const [dispute, plan] = await Promise.all([
    prisma.dispute.findFirst({ where: { invoiceId: id, status: 'OUVERT' }, orderBy: { createdAt: 'desc' }, include: { pieces: true } }),
    prisma.paymentPlan.findFirst({ where: { invoiceId: id }, orderBy: { proposedAt: 'desc' }, include: { installments: true } }),
  ]);
  const procedure = await prisma.procedure.findFirst({
    where: { invoiceId: id },
    orderBy: { sentAt: 'desc' },
    include: { bailiff: true, events: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] } },
  });
  const procedureOpen = !!procedure && procedure.status !== 'REGLEE' && procedure.status !== 'ABANDONNEE';
  const paidSincePlan = plan ? view.amountTtc - view.outstanding - plan.paidAtStart : 0;

  return (
    <section className="stack">
      <Link href="/">← Tableau de bord</Link>
      <header>
        <p className="muted">{view.clientName}</p>
        <h1>Facture {view.number}</h1>
        <p>
          <span className={`chip stage-${view.stage}`} data-testid="stage">{STAGE_LABELS[view.stage]}</span>{' '}
          <span className="muted">Émise le {formatDate(view.issueDate)}, échéance le {formatDate(view.dueDate)}</span>
        </p>
      </header>

      <div className="card stack">
        <h2>Ce qu'on vous doit</h2>
        {view.chargesError && <p role="alert" className="error">{view.chargesError}. Les pénalités ne peuvent pas être calculées.</p>}
        <dl className="breakdown">
          <dt>Montant de la facture</dt><dd><Money cents={view.amountTtc} /></dd>
          <dt>Reste à payer</dt><dd><Money cents={view.outstanding} /></dd>
          {view.charges && view.outstanding > 0 && (
            <>
              <dt>Pénalités de retard ({view.charges.daysLate} jours)</dt><dd><Money cents={view.charges.penalties} /></dd>
              <dt>Indemnité forfaitaire de recouvrement</dt><dd><Money cents={view.charges.indemnity} /></dd>
              <dt><strong>Total dû</strong></dt><dd><strong><Money cents={view.charges.totalDue} /></strong></dd>
            </>
          )}
        </dl>
      </div>

      <div className="card stack">
        <h2>Que faire ?</h2>
        {view.clientCommercant === 'A_CONFIRMER' && view.outstanding > 0 && (
          <div className="callout stack">
            <p>Votre client est-il commerçant ?</p>
            <div className="row">
              <form action={confirmClientCommercantAction.bind(null, view.clientId, 'OUI')}><button type="submit">Oui</button></form>
              <form action={confirmClientCommercantAction.bind(null, view.clientId, 'NON')}><button type="submit" className="secondary">Non</button></form>
            </div>
          </div>
        )}
        {view.routing.procedure === 'STATUT_ENTREPRISE_A_CONFIRMER' && (
          <div className="callout stack">
            <p>Votre entreprise est-elle commerçante ?</p>
            <p className="muted">C'est le cas si elle est inscrite au registre du commerce et des sociétés (SARL, SAS, commerçant…).</p>
            <div className="row">
              <form action={confirmOrganisationCommercantAction.bind(null, 'OUI')}>
                <button type="submit">Oui, mon entreprise est commerçante</button>
              </form>
              <form action={confirmOrganisationCommercantAction.bind(null, 'NON')}>
                <button type="submit" className="secondary">Non</button>
              </form>
            </div>
          </div>
        )}
        <p data-testid="routing-reason">{view.routing.reason}</p>
        {view.routing.deadline && <p className="error">Date limite : {formatDate(view.routing.deadline)}</p>}
        {legalNote && (
          <details>
            <summary>En savoir plus</summary>
            <p className="muted">{legalNote}</p>
            <p className="muted">La créance se prescrit le {formatDate(view.routing.prescriptionDate)}.</p>
          </details>
        )}
        {view.outstanding > 0 && !procedureOpen && (
          <Link className="button" href={`/factures/${view.id}/dossier`}>
            Préparer le dossier pour le commissaire de justice
          </Link>
        )}
      </div>

      {dossier === 'envoye' && procedure && (
        <p role="status" className="callout">Dossier transmis à {procedure.bailiff.name}.</p>
      )}
      {procedure && (procedureOpen || procedure.status === 'REGLEE') && (
        <ProcedureBlock
          today={asOf}
          error={(procedureError ?? (renvoi && renvoi !== 'ok' ? renvoi : undefined))?.slice(0, 200) ?? null}
          disputeAfter={disputeAfterSend(dispute, procedure.sentAt)}
          notice={renvoi === 'ok' ? `Dossier renvoyé à ${procedure.bailiff.name}.` : null}
          p={{
            id: procedure.id,
            type: procedure.type,
            status: procedure.status,
            sentAt: procedure.sentAt,
            mailed: !!procedure.bailiffMailedAt,
            bailiff: { name: procedure.bailiff.name, office: procedure.bailiff.office },
            events: procedure.events.map((e) => ({ id: e.id, status: e.status, date: e.date, note: e.note })),
          }}
        />
      )}

      {dispute && (
        <DisputeCard d={{ id: dispute.id, reason: dispute.reason, comment: dispute.comment, createdAt: dispute.createdAt, pieces: dispute.pieces.map((p) => p.originalName) }} />
      )}
      {plan && (
        <PlanCard today={asOf} error={planError?.slice(0, 200) ?? null} p={{ id: plan.id, status: plan.status, proposedAt: plan.proposedAt, chargesLeftOut: plan.chargesLeftOut, installments: allocate(plan.installments, plan.status === 'ACCEPTE' || plan.status === 'TERMINE' ? paidSincePlan : 0) }} />
      )}

      <Reminders
        status={reminders}
        invoiceId={view.id}
        clientId={view.clientId}
        paused={invoiceRow.remindersPaused}
        open={view.outstanding > 0 && !view.contested}
      />

      <div className="card stack">
        <h2>Dossier de preuve <ProofDots dots={view.proof.dots} /></h2>
        <ul className="checklist">
          {CHECKLIST.map((c) => {
            const ok = c.types.some((t) => present.has(t));
            return <li key={c.label} className={ok ? 'ok' : 'ko'}>{ok ? '✓' : '○'} {c.label}</li>;
          })}
        </ul>
        {pieces.length > 0 && (
          <ul className="muted">
            {pieces.map((p) => <li key={p.id}>{PROOF_LABELS[p.type]} : {p.originalName}</li>)}
          </ul>
        )}
        <ProofForm invoiceId={view.id} />
      </div>

      {view.outstanding > 0 && (
        <div className="card stack">
          <h2>Enregistrer un paiement</h2>
          <PaymentForm invoiceId={view.id} defaultDate={asOf} />
        </div>
      )}

      {view.outstanding > 0 && <ClientSpaceLink url={debtorLink(view.id)} />}

      {!dispute && (
        <form action={setContestedAction.bind(null, view.id, !view.contested)}>
          <button type="submit" className="secondary">
            {view.contested ? 'Lever la contestation' : 'Marquer comme contestée'}
          </button>
        </form>
      )}
    </section>
  );
}
