import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildSchedule, evaluateProposal } from '@/domain/plan';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import type { ISODate } from '@/domain/types';
import { todayParis } from '@/domain/dates';
import { recordAudit } from '@/server/audit';
import { withInvoiceLock } from '@/server/lock';
import { prisma } from '@/server/db';
import { getTransport, type MailTransport } from '@/server/mail/transport';
import type { PaymentGateway } from '@/server/payments/gateway';
import { bossEmail, loadInvoiceState, outstandingOf, totalPaid, type InvoiceState } from '@/server/reminders/state';
import { MAX_UPLOAD_BYTES, orgDir, saveUpload } from '@/server/storage';
import { DISPUTE_LABELS, notifyBossDispute, notifyBossDisputeDuringProcedure, notifyBossPlan, notifyDebtorPlan, type DisputeReasonCode } from './notify';
import { claimedCharges, getDebtorView } from './view';

export type DebtorResult = { ok: true; message: string } | { ok: false; error: string };

const ACTOR = 'debiteur';
const MAX_PIECES = 3;
const MAX_COMMENT = 1000;
/** Minimum accepté par Stripe pour un paiement en euros (50 centimes). */
const MIN_ONLINE_AMOUNT = 50;
const NOT_FOUND: DebtorResult = { ok: false, error: 'Facture introuvable.' };
const ALREADY_PAID: DebtorResult = { ok: false, error: 'Cette facture est déjà réglée.' };
const CONTESTED: DebtorResult = { ok: false, error: "Vous avez signalé un problème sur cette facture : l'entreprise reviendra vers vous." };
const PENDING_STATUSES = ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] as const;

/** Annule les relances pas encore parties de la facture. */
async function cancelPending(invoiceId: string, reason: string) {
  await prisma.message.updateMany({
    where: { invoiceId, status: { in: [...PENDING_STATUSES] } },
    data: { status: 'ANNULE', cancelReason: reason },
  });
}

/** Un e-mail qui échoue ne doit pas faire échouer l'action du débiteur : on le note. */
async function safely(orgId: string, what: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    await recordAudit(orgId, ACTOR, 'notification.echec', { quoi: what, erreur: (e as Error).message });
  }
}


const activePlan = (invoiceId: string) =>
  prisma.paymentPlan.findFirst({ where: { invoiceId, status: { in: ['ACCEPTE', 'EN_ATTENTE'] } }, include: { installments: true } });

const openProcedureOf = (invoiceId: string) =>
  prisma.procedure.findFirst({ where: { invoiceId, status: { notIn: ['REGLEE', 'ABANDONNEE'] } }, select: { id: true, type: true } });

export async function proposePlan(
  invoiceId: string,
  p: { count: number; firstDate: ISODate },
  today: ISODate,
  transport: MailTransport = getTransport(),
): Promise<DebtorResult> {
  const s = await loadInvoiceState(invoiceId);
  if (!s) return NOT_FOUND;
  const outstanding = outstandingOf(s);
  if (outstanding <= 0) return ALREADY_PAID;
  if (s.contested) return CONTESTED;
  const verdict = evaluateProposal({ count: p.count, firstDate: p.firstDate, today, maxAuto: s.organisation.planMaxInstallments });
  if (!verdict.ok) return verdict;
  const schedule = buildSchedule(outstanding, p.count, p.firstDate);
  // L'échéancier porte sur le montant de la facture : les pénalités déjà réclamées restent à part, et le dirigeant le sait.
  const claimed = await claimedCharges(s, today);
  const chargesLeftOut = claimed ? claimed.totalDue - claimed.outstanding : 0;
  const created = await withInvoiceLock(invoiceId, async () => {
    if (await activePlan(invoiceId)) return null;
    // Après un échéancier non respecté, toute nouvelle proposition passe par l'entreprise.
    const broken = await prisma.paymentPlan.count({ where: { invoiceId, status: 'ROMPU' } });
    // Relue sous le verrou : dossier chez le commissaire, l'entreprise décide elle-même.
    const procedureOpen = !!(await openProcedureOf(invoiceId));
    const auto = verdict.decision === 'AUTO' && broken === 0 && !procedureOpen;
    const plan = await prisma.paymentPlan.create({
      data: {
        organisationId: s.organisationId,
        invoiceId,
        status: auto ? 'ACCEPTE' : 'EN_ATTENTE',
        total: outstanding,
        paidAtStart: totalPaid(s),
        chargesLeftOut,
        ...(auto ? { decidedAt: new Date(), decidedBy: 'automatique' } : {}),
        installments: { create: schedule },
      },
    });
    return { plan, auto, procedureOpen };
  });
  if (!created) return { ok: false, error: 'Un échéancier est déjà en place pour cette facture.' };
  const { plan, auto: accepted } = created;
  await cancelPending(invoiceId, BLOCK_LABELS[accepted ? 'ECHEANCIER' : 'ECHEANCIER_DEMANDE']);
  await recordAudit(s.organisationId, ACTOR, 'debiteur.echeancier_propose', { invoiceId, planId: plan.id, mensualites: p.count, accepte: accepted });

  const mail = {
    orgName: s.organisation.name, clientName: s.client.name, invoiceId, invoiceNumber: s.number,
    installments: schedule, iban: s.organisation.iban, bic: s.organisation.bic, chargesLeftOut,
    procedureOpen: created.procedureOpen,
  };
  const boss = bossEmail(s);
  if (boss) await safely(s.organisationId, 'echeancier.dirigeant', () => notifyBossPlan(transport, boss, mail, accepted));
  const client = s.client.email?.trim();
  if (client) {
    await safely(s.organisationId, 'echeancier.client', () =>
      notifyDebtorPlan(transport, client, mail, accepted ? 'ACCEPTE' : 'TRANSMIS', s.organisation.replyToEmail ?? boss ?? undefined),
    );
  }
  return {
    ok: true,
    message: accepted
      ? 'Échéancier accepté. Vous allez recevoir le calendrier par e-mail.'
      : `Votre proposition a été transmise à ${s.organisation.name}, qui vous répondra.`,
  };
}

export async function reportDispute(
  invoiceId: string,
  d: { reason: string; comment: string; files: File[] },
  today: ISODate,
  transport: MailTransport = getTransport(),
): Promise<DebtorResult> {
  const s = await loadInvoiceState(invoiceId);
  if (!s) return NOT_FOUND;
  if (outstandingOf(s) <= 0) return ALREADY_PAID;
  if (await prisma.dispute.findFirst({ where: { invoiceId, status: 'OUVERT' } })) {
    return { ok: false, error: "Vous avez déjà signalé un problème sur cette facture : l'entreprise reviendra vers vous." };
  }
  if (!(d.reason in DISPUTE_LABELS)) return { ok: false, error: 'Choisissez un motif.' };
  const reason = d.reason as DisputeReasonCode;
  const comment = d.comment.trim();
  if (reason === 'AUTRE' && !comment) return { ok: false, error: 'Expliquez le problème en quelques mots.' };
  if (comment.length > MAX_COMMENT) return { ok: false, error: 'Votre commentaire est trop long (1 000 caractères au plus).' };
  const files = d.files.filter((f) => f.size > 0);
  if (files.length > MAX_PIECES) return { ok: false, error: 'Trois pièces au plus.' };
  if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES) return { ok: false, error: 'Pièces trop volumineuses : 10 Mo au total.' };

  const saved: { path: string; originalName: string }[] = [];
  for (const f of files) {
    try {
      saved.push(await saveUpload(s.organisationId, f));
    } catch (e) {
      await Promise.all(saved.map((f) => rm(f.path, { force: true }).catch(() => undefined)));
      return { ok: false, error: (e as Error).message };
    }
  }
  const dropSaved = () => Promise.all(saved.map((f) => rm(f.path, { force: true }).catch(() => undefined)));
  const created = await withInvoiceLock(invoiceId, async () => {
    if (await prisma.dispute.findFirst({ where: { invoiceId, status: 'OUVERT' } })) return false;
    // Relue sous le verrou : un dossier envoyé pendant que le client remplissait le formulaire compte.
    const openProcedure = await openProcedureOf(invoiceId);
    const createDispute = prisma.dispute.create({
      data: {
        organisationId: s.organisationId,
        invoiceId,
        reason,
        comment,
        pieces: {
          create: saved.map((f) => ({ invoiceId, type: 'AUTRE' as const, filePath: f.path, originalName: f.originalName, source: 'DEBITEUR' })),
        },
      },
    });
    await prisma.$transaction([createDispute, prisma.invoice.update({ where: { id: invoiceId }, data: { contested: true } })]);
    return { openProcedure };
  }).catch(async (e) => {
    // Les pièces d'un litige enregistré ne sont jamais effacées, même si la suite a échoué.
    const kept = await prisma.proofPiece.count({ where: { filePath: { in: saved.map((f) => f.path) } } });
    if (kept === 0) await dropSaved();
    throw e;
  });
  if (!created) {
    await dropSaved();
    return { ok: false, error: "Vous avez déjà signalé un problème sur cette facture : l'entreprise reviendra vers vous." };
  }
  await cancelPending(invoiceId, BLOCK_LABELS.LITIGE);
  await recordAudit(s.organisationId, ACTOR, 'debiteur.litige', { invoiceId, motif: reason, pieces: saved.length, le: today });
  const boss = bossEmail(s);
  if (boss) {
    await safely(s.organisationId, 'litige.dirigeant', () =>
      notifyBossDispute(transport, boss, { clientName: s.client.name, invoiceId, invoiceNumber: s.number, reason, comment, pieces: saved.length }),
    );
  }
  // Dossier chez le commissaire : la procédure sans juge n'est plus possible sur une facture contestée.
  const procedure = created.openProcedure;
  if (procedure) {
    await recordAudit(s.organisationId, ACTOR, 'procedure.litige', { invoiceId, procedureId: procedure.id });
    if (boss) {
      await safely(s.organisationId, 'litige.procedure', () =>
        notifyBossDisputeDuringProcedure(transport, boss, {
          clientName: s.client.name, invoiceId, invoiceNumber: s.number, procedureType: procedure.type,
        }),
      );
    }
  }
  return { ok: true, message: `Merci. Votre message a été transmis à ${s.organisation.name}, qui reviendra vers vous. Les relances sont arrêtées sur cette facture.` };
}

export type DebtorAction = 'PDF' | 'PAIEMENT' | 'ECHEANCIER' | 'LITIGE';

/**
 * Preuve de réception : créée à la première action explicite du débiteur (jamais à l'affichage,
 * que les filtres anti-spam déclenchent seuls).
 */
export async function recordDebtorProof(invoiceId: string, action: DebtorAction, now: Date = new Date()): Promise<void> {
  // Sous le verrou de la facture : deux clics simultanés ne créent qu'une preuve.
  await withInvoiceLock(invoiceId, () => writeDebtorProof(invoiceId, action, now));
}

async function writeDebtorProof(invoiceId: string, action: DebtorAction, now: Date): Promise<void> {
  const exists = await prisma.proofPiece.findFirst({ where: { invoiceId, type: 'PREUVE_RECEPTION', source: 'DEBITEUR' } });
  if (exists) return;
  const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) return;
  const when = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long', timeStyle: 'short' }).format(now);
  const dir = orgDir(invoice.organisationId);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `consultation-${invoiceId}.txt`);
  await writeFile(filePath, `Facture ${invoice.number}\nEspace débiteur consulté le ${when} (heure de Paris) — action : ${action}\n`);
  await prisma.proofPiece.create({
    data: {
      invoiceId,
      type: 'PREUVE_RECEPTION',
      filePath,
      originalName: `consultation-${invoice.number}-${todayParis(now)}.txt`.replace(/[^A-Za-z0-9._-]/g, '_'),
      source: 'DEBITEUR',
    },
  });
  await recordAudit(invoice.organisationId, ACTOR, 'debiteur.consultation', { invoiceId, action, le: now.toISOString() });
}

/** Prochaine somme à payer en ligne : la mensualité en cours si un échéancier est accepté, sinon le total dû. */
export async function startCheckout(
  invoiceId: string,
  gateway: PaymentGateway | null,
  returnUrl: string,
  today: ISODate,
): Promise<DebtorResult & { url?: string }> {
  const view = await getDebtorView(invoiceId, today);
  if (!view) return NOT_FOUND;
  if (view.state === 'SOLDEE') return ALREADY_PAID;
  if (view.state === 'CONTESTEE') return CONTESTED;
  const s = (await loadInvoiceState(invoiceId)) as InvoiceState;
  if (s.sepaHolds.length > 0) {
    return { ok: false, error: 'Un prélèvement est déjà en cours pour cette facture : votre banque doit le confirmer, sous quelques jours.' };
  }
  const accountId = s.organisation.stripeAccountId;
  if (!gateway || !accountId || !s.organisation.stripeChargesEnabled) {
    return { ok: false, error: "Le paiement en ligne n'est pas disponible : vous pouvez régler par virement." };
  }
  const next = view.state === 'ECHEANCIER' ? view.plan?.installments.find((i) => i.remaining > 0) ?? null : null;
  const amount = next ? next.remaining : view.totalDue;
  if (amount < MIN_ONLINE_AMOUNT) {
    return { ok: false, error: 'Le montant restant est trop faible pour un paiement en ligne : vous pouvez le régler par virement.' };
  }
  let url: string;
  try {
    ({ url } = await gateway.createCheckout(accountId, {
    amount,
    description: next ? `Facture ${view.invoiceNumber}, mensualité ${next.rank} — ${view.orgName}` : `Facture ${view.invoiceNumber} — ${view.orgName}`,
    invoiceId,
    installmentId: next?.id ?? null,
    successUrl: `${returnUrl}?paiement=merci`,
    cancelUrl: returnUrl,
    customerEmail: view.clientEmail,
    }));
  } catch (e) {
    await recordAudit(s.organisationId, ACTOR, 'stripe.paiement_indisponible', { invoiceId, erreur: (e as Error).message.slice(0, 500) });
    return { ok: false, error: 'Le paiement en ligne est momentanément indisponible : vous pouvez régler par virement.' };
  }
  await recordAudit(s.organisationId, ACTOR, 'debiteur.paiement_demande', { invoiceId, montant: amount });
  return { ok: true, message: 'Redirection vers le paiement sécurisé.', url };
}
