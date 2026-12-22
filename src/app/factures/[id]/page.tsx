import Link from 'next/link';
import { ChargesBreakdown } from './ChargesBreakdown';
import { notFound } from 'next/navigation';
import { Company } from '@/components/Company';
import { Icon } from '@/components/Icon';
import { Money } from '@/components/Money';
import { Submit } from '@/components/Submit';
import { daysBetween, todayParis } from '@/domain/dates';
import { invoiceTrack } from '@/domain/overview';
import { PROCEDURE_LEGAL_NOTES } from '@/domain/routing';
import { PROOF_LABELS, type ProofType } from '@/domain/proof';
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
import { dossierResendBlocker } from '@/server/procedure/service';
import { getReminderStatus } from '@/server/reminders/status';
import { ProcedureBlock } from './ProcedureBlock';
import { can } from '@/domain/roles';
import { Letters } from './Letters';
import { Payments } from './Payments';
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
  searchParams: Promise<{ echeancier?: string; procedure?: string; dossier?: string; renvoi?: string; courrier?: string }>;
}) {
  const { id } = await params;
  const { echeancier: planError, procedure: procedureError, dossier, renvoi, courrier } = await searchParams;
  const { organisation, role } = await requireOrganisation();
  const [follow, decide] = [can(role, 'suivre'), can(role, 'decider')];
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
  const resendBlocked = procedure && procedureOpen ? await dossierResendBlocker(procedure) : null;
  const paidSincePlan = plan ? view.amountTtc - view.outstanding - plan.paidAtStart : 0;

  const [sms, letters, payments] = await Promise.all([
    prisma.smsMessage.findMany({ where: { invoiceId: id }, orderBy: { createdAt: 'desc' } }),
    prisma.letter.findMany({ where: { invoiceId: id }, orderBy: { createdAt: 'desc' } }),
    prisma.payment.findMany({ where: { invoiceId: id }, orderBy: { date: 'asc' }, include: { bankTransaction: { select: { label: true } } } }),
  ]);
  const lettersInProgress = letters.some((l) => !l.test && l.status !== 'ECHEC' && l.status !== 'RETOURNE');

  const daysLate = view.outstanding > 0 ? daysBetween(view.dueDate, asOf) : 0;
  const total = view.outstanding > 0 && view.charges ? view.charges.totalDue : view.outstanding;
  const track = invoiceTrack({
    stage: view.stage,
    overdue: asOf > view.dueDate,
    sent: reminders.messages.filter((m) => m.status === 'ENVOYE').map((m) => m.kind),
  });
  const dossierLink = view.stage === 'EN_RETARD' || view.stage === 'PRETE';

  return (
    <section className="page">
      <Link className="back" href="/"><Icon name="back" size={18} /> Tableau de bord</Link>
      <header className="row-between">
        <div className="stack-tight">
        <div className="row">
          <h1>{view.clientName}</h1>
          <span className={`chip stage-${view.stage}`} data-testid="stage">{STAGE_LABELS[view.stage]}</span>
        </div>
        <p className="muted">
          Facture {view.number} · émise le {formatDate(view.issueDate)}, échéance le {formatDate(view.dueDate)}
          {daysLate > 0 && <> · <strong>{daysLate} jour{daysLate > 1 ? 's' : ''} de retard</strong></>}
        </p>
        </div>
        <p className="due">
          <span className="muted small">{view.outstanding > 0 ? 'On vous doit' : 'Montant réglé'}</span><br />
          <span className="amount"><Money cents={view.outstanding > 0 ? total : view.amountTtc} /></span>
        </p>
      </header>

      {dossier === 'envoye' && procedure && <p role="status">Dossier transmis à {procedure.bailiff.name}.</p>}

      {courrier === 'ok' && <p role="status">Recommandé confié à MySendingBox. Vous suivez son acheminement ci-dessous.</p>}
      {courrier === 'essai' && <p role="status">Essai réussi : rien n&apos;a été posté ni facturé.</p>}

      <div className="columns">
        <div className="stack">
          {dispute && (
            <DisputeCard follow={follow} d={{ id: dispute.id, reason: dispute.reason, comment: dispute.comment, createdAt: dispute.createdAt, pieces: dispute.pieces.map((p) => p.originalName) }} />
          )}
          {plan && (
            <PlanCard decide={decide} today={asOf} error={planError?.slice(0, 200) ?? null} p={{ id: plan.id, status: plan.status, proposedAt: plan.proposedAt, chargesLeftOut: plan.chargesLeftOut, installments: allocate(plan.installments, plan.status === 'ACCEPTE' || plan.status === 'TERMINE' ? paidSincePlan : 0) }} />
          )}

          <div className={view.stage === 'PRETE' ? 'card stack todo' : 'card stack'}>
            <h2>Que faire ?</h2>
            {follow && view.clientCommercant === 'A_CONFIRMER' && view.outstanding > 0 && (
              <div className="question stack">
                <p>Votre client est-il commerçant ?</p>
                <div className="row">
                  <form action={confirmClientCommercantAction.bind(null, view.clientId, 'OUI')}><Submit>Oui</Submit></form>
                  <form action={confirmClientCommercantAction.bind(null, view.clientId, 'NON')}><Submit className="secondary">Non</Submit></form>
                </div>
              </div>
            )}
            {decide && view.routing.procedure === 'STATUT_ENTREPRISE_A_CONFIRMER' && (
              <div className="question stack">
                <p>Votre entreprise est-elle commerçante ?</p>
                <p className="muted">C&apos;est le cas si elle est inscrite au registre du commerce et des sociétés (SARL, SAS, commerçant…).</p>
                <div className="row">
                  <form action={confirmOrganisationCommercantAction.bind(null, 'OUI')}>
                    <Company id={organisation.id} />
                    <Submit>Oui, mon entreprise est commerçante</Submit>
                  </form>
                  <form action={confirmOrganisationCommercantAction.bind(null, 'NON')}>
                    <Company id={organisation.id} />
                    <Submit className="secondary">Non</Submit>
                  </form>
                </div>
              </div>
            )}
            <p data-testid="routing-reason">{view.routing.reason}</p>
            {view.routing.deadline && <p className="panel-bad error"><strong>Date limite : {formatDate(view.routing.deadline)}</strong></p>}
            {dossierLink && (
              <div>
                <Link className={view.stage === 'PRETE' ? 'button' : 'button secondary'} href={`/factures/${view.id}/dossier`}>
                  Préparer le dossier pour le commissaire de justice
                </Link>
              </div>
            )}
            {decide && dossierLink && !lettersInProgress && (
              <p className="small"><Link href={`/factures/${view.id}/recommande`}>Envoyer une mise en demeure en recommandé</Link></p>
            )}
            {legalNote && (
              <details>
                <summary>En savoir plus</summary>
                <div className="stack">
                  <p className="muted">{legalNote}</p>
                  <p className="muted">La créance se prescrit le {formatDate(view.routing.prescriptionDate)}.</p>
                </div>
              </details>
            )}
          </div>

          {procedure && (procedureOpen || procedure.status === 'REGLEE') && (
            <ProcedureBlock
              decide={decide}
              today={asOf}
              error={(procedureError ?? (renvoi && renvoi !== 'ok' ? renvoi : undefined))?.slice(0, 200) ?? null}
              resendBlocked={resendBlocked}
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

          <Reminders
            status={reminders}
            invoiceId={view.id}
            clientId={view.clientId}
            paused={invoiceRow.remindersPaused}
            open={view.outstanding > 0 && !view.contested}
            follow={follow}
            decide={decide}
            sms={sms}
          />

          <Letters letters={letters} />

          <div className="card stack">
            <div className="row-between">
              <h2>Dossier de preuve</h2>
              <ProofDots dots={view.proof.dots} />
            </div>
            <ul className="checklist">
              {CHECKLIST.map((c) => {
                const ok = c.types.some((t) => present.has(t));
                return (
                  <li key={c.label} className={ok ? 'ok' : 'ko'}>
                    <Icon name={ok ? 'check' : 'plus'} />
                    <span>{c.label}{!ok && <span className="small"> (manquant)</span>}</span>
                  </li>
                );
              })}
            </ul>
            {pieces.length > 0 && (
              <ul className="pieces muted small">
                {pieces.map((p) => <li key={p.id}><Icon name="file" size={18} /><span>{PROOF_LABELS[p.type]} : {p.originalName}</span></li>)}
              </ul>
            )}
            {follow && (
              <details>
                <summary>Ajouter une pièce au dossier</summary>
                <ProofForm invoiceId={view.id} />
              </details>
            )}
          </div>
        </div>

        <aside className="stack">
          <div className="card stack">
            <h2>Détail du montant</h2>
            {view.chargesError && <p role="alert" className="error">{view.chargesError}. Les pénalités ne peuvent pas être calculées.</p>}
            <ChargesBreakdown amountTtc={view.amountTtc} outstanding={view.outstanding} charges={view.charges} clientCommercant={view.clientCommercant} />
          </div>
          <Payments payments={payments} follow={follow} />
          {follow && view.outstanding > 0 && (
            <details className="card">
              <summary>Votre client a payé ?</summary>
              <PaymentForm invoiceId={view.id} defaultDate={asOf} />
            </details>
          )}
          <div className="card stack">
            <h2>Avancement</h2>
            <ol className="track">
              {track.map((s) => (
                <li key={s.label} className={s.state} aria-current={s.state === 'next' ? 'step' : undefined}>
                  <span>{s.label}{s.state === 'done' && <span className="small muted"> · fait</span>}</span>
                </li>
              ))}
            </ol>
          </div>
          <p><Link href={`/clients/${view.clientId}`}>Coordonnées de {view.clientName}</Link></p>
          {/* Ce lien permet d'agir à la place du client : il n'est pas montré en consultation seule. */}
          {follow && view.outstanding > 0 && <ClientSpaceLink url={debtorLink(view.id)} />}
          {follow && !dispute && (
            <form action={setContestedAction.bind(null, view.id, !view.contested)}>
              <Submit className="quiet">{view.contested ? 'Lever la contestation' : 'Marquer comme contestée'}</Submit>
            </form>
          )}
        </aside>
      </div>
    </section>
  );
}
