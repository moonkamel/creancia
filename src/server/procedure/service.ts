import { orgDir } from '@/server/storage';
import { BOSS_ORDER } from '@/server/boss';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { formatEuros } from '@/domain/compose';
import { todayParis } from '@/domain/dates';
import {
  CLOSED_STATUSES, assessDossier, checkProcedureEvent, resendBlocker, type DossierAssessment, type ProcedureStatus,
} from '@/domain/dossier';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import { PROCEDURE_REASONS } from '@/domain/routing';
import type { ISODate } from '@/domain/types';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { SIGN_OFF, appUrl } from '@/server/debtor/notify';
import { getInvoiceView, type InvoiceView } from '@/server/invoice-view';
import { withInvoiceLock } from '@/server/lock';
import { getTransport, type MailTransport } from '@/server/mail/transport';
import { textToHtml } from '@/domain/compose';
import { loadInvoiceState, outstandingOf } from '@/server/reminders/state';
import { listActiveBailiffs } from '@/server/repos/bailiffs';
import { dossierLink } from '@/server/tokens';
import { buildDossier, planEntries, type DossierEntry } from './archive';

const IN_FLIGHT = ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] as const;
const OPEN = { status: { notIn: CLOSED_STATUSES } };

/** Le commissaire demandé pour ce dossier, sinon celui de l'entreprise ; `null` s'il n'est plus actif. */
async function pickBailiff(orgId: string, bailiffId: string | undefined) {
  const picked = bailiffId
    ? await prisma.bailiff.findUnique({ where: { id: bailiffId } })
    : (await prisma.organisation.findUniqueOrThrow({ where: { id: orgId }, include: { bailiff: true } })).bailiff;
  return picked?.active ? picked : null;
}

async function loadContext(orgId: string, invoiceId: string, today: ISODate, bailiffId?: string) {
  const [view, bailiff, invoice] = await Promise.all([
    getInvoiceView(orgId, invoiceId, today),
    pickBailiff(orgId, bailiffId),
    prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId, organisationId: orgId },
      include: {
        proofPieces: true,
        paymentPlans: { where: { status: { in: ['ACCEPTE', 'EN_ATTENTE'] } }, take: 1 },
        procedures: { where: OPEN, take: 1 },
      },
    }),
  ]);
  const assessment = assessDossier({
    procedure: view.routing.procedure,
    outstanding: view.outstanding,
    plan: (invoice.paymentPlans[0]?.status as 'ACCEPTE' | 'EN_ATTENTE' | undefined) ?? null,
    openProcedure: invoice.procedures.length > 0,
    present: invoice.proofPieces.map((p) => p.type),
    bailiffChosen: !!bailiff,
  });
  return { view, invoice, bailiff, assessment };
}

export interface DossierPreview {
  assessment: DossierAssessment;
  view: InvoiceView;
  bailiff: { id: string; name: string; office: string } | null;
  /** Commissaires partenaires, pour en choisir un autre pour ce dossier. */
  bailiffs: Array<{ id: string; name: string; office: string }>;
  entries: DossierEntry[];
  procedure: Awaited<ReturnType<typeof latestProcedure>>;
}

const latestProcedure = (invoiceId: string) =>
  prisma.procedure.findFirst({
    where: { invoiceId },
    orderBy: { sentAt: 'desc' },
    include: { events: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }, bailiff: true },
  });

/** Aperçu du dossier ; `null` si la facture n'appartient pas à l'entreprise (toute autre erreur remonte). */
export async function getDossierPreview(orgId: string, invoiceId: string, today: ISODate, bailiffId?: string): Promise<DossierPreview | null> {
  if (!(await prisma.invoice.findFirst({ where: { id: invoiceId, organisationId: orgId }, select: { id: true } }))) return null;
  const { view, invoice, bailiff, assessment } = await loadContext(orgId, invoiceId, today, bailiffId);
  return {
    assessment,
    view,
    bailiff: bailiff ? { id: bailiff.id, name: bailiff.name, office: bailiff.office } : null,
    bailiffs: (await listActiveBailiffs()).map(({ id, name, office }) => ({ id, name, office })),
    entries: planEntries(invoice.proofPieces),
    procedure: await latestProcedure(invoiceId),
  };
}

export type SendResult = { ok: true; procedureId: string } | { ok: false; reasons: string[] };

/** Envoie le dossier au commissaire de justice choisi, après revérification sous le verrou de la facture. */
export async function sendDossier(
  orgId: string, invoiceId: string, actor: string, opts: { today: ISODate; now: Date; transport?: MailTransport; bailiffId?: string },
): Promise<SendResult> {
  const result = await withInvoiceLock(invoiceId, async (): Promise<SendResult> => {
    const { view, bailiff, assessment } = await loadContext(orgId, invoiceId, opts.today, opts.bailiffId);
    if (!assessment.ready || !bailiff) return { ok: false, reasons: assessment.blockers };
    const { zip, summaryPdf } = await buildDossier(orgId, invoiceId, opts.today, { name: bailiff.name, office: bailiff.office });
    const dir = orgDir(orgId, 'dossiers');
    await mkdir(dir, { recursive: true });
    // Fichiers d'abord, sous un identifiant choisi ici : un échec d'écriture ne laisse aucune procédure en base.
    const procedureId = `proc_${randomUUID()}`;
    const archivePath = path.join(dir, `${procedureId}.zip`);
    const summaryPath = path.join(dir, `${procedureId}.pdf`);
    try {
      await writeFile(archivePath, zip);
      await writeFile(summaryPath, summaryPdf);
      await prisma.$transaction([
        prisma.procedure.create({
          data: {
            id: procedureId,
            organisationId: orgId,
            invoiceId,
            type: view.routing.procedure,
            bailiffId: bailiff.id,
            status: 'ENVOYEE',
            archivePath,
            summaryPath,
            sentAt: opts.now,
            sentBy: actor,
            events: { create: { status: 'ENVOYEE', date: opts.today, createdBy: actor } },
          },
        }),
        prisma.message.updateMany({
          where: { invoiceId, status: { in: [...IN_FLIGHT] } },
          data: { status: 'ANNULE', cancelReason: BLOCK_LABELS.PROCEDURE_EN_COURS },
        }),
      ]);
    } catch (e) {
      await Promise.all([rm(archivePath, { force: true }), rm(summaryPath, { force: true })]);
      throw e;
    }
    const procedure = { id: procedureId };
    await recordAudit(orgId, actor, 'dossier.envoye', { invoiceId, procedureId: procedure.id, procedure: view.routing.procedure, bailiffId: bailiff.id });
    return { ok: true, procedureId: procedure.id };
  });
  if (result.ok) await mailDossier(orgId, result.procedureId, actor, opts.now, () => opts.transport ?? getTransport(), true);
  return result;
}

/** E-mail au commissaire (fiche jointe et lien de téléchargement), puis copie au dirigeant. Un échec est journalisé ; renvoie s'il est parti. */
async function mailDossier(
  orgId: string, procedureId: string, actor: string, now: Date, transportOf: () => MailTransport, copyToBoss: boolean,
): Promise<boolean> {
  let transport: MailTransport;
  const p = await prisma.procedure.findFirstOrThrow({
    where: { id: procedureId, organisationId: orgId },
    include: {
      bailiff: true,
      invoice: { include: { client: true, organisation: { include: { users: { orderBy: BOSS_ORDER } } } } },
    },
  });
  const org = p.invoice.organisation;
  const boss = org.users[0]?.email ?? null;
  const replyTo = org.replyToEmail ?? boss ?? undefined;
  const view = await getInvoiceView(orgId, p.invoiceId, todayParis(p.sentAt));
  const subject = `Dossier de recouvrement — ${org.name} contre ${p.invoice.client.name}, facture ${p.invoice.number}`;
  const total = view.charges ? view.charges.totalDue : view.outstanding;
  const text = [
    `Maître,`,
    `${org.name} (SIREN ${org.siren}) vous transmet, par l'intermédiaire de Créancia, le dossier de recouvrement de sa facture ${p.invoice.number} envers ${p.invoice.client.name}${p.invoice.client.siren ? ` (SIREN ${p.invoice.client.siren})` : ''}.`,
    `Montant réclamé : ${formatEuros(total)}. ${PROCEDURE_REASONS[p.type as keyof typeof PROCEDURE_REASONS] ?? ''}`,
    `La fiche de synthèse est jointe. Le dossier complet (décompte et pièces numérotées) se télécharge ici, pendant 30 jours : ${dossierLink(p.id, now)}`,
    `Pour toute question, répondez à ce message : il parviendra à ${org.name}.`,
    'Créancia, pour le compte de ' + org.name,
  ].join('\n\n');
  try {
    transport = transportOf();
    await transport.send({
      to: p.bailiff.email,
      fromName: `${org.name} (via Créancia)`,
      replyTo,
      subject,
      text,
      html: textToHtml(text),
      attachments: [{ name: `fiche-de-synthese-${p.invoice.number}.pdf`.replace(/[^A-Za-z0-9._-]/g, '_'), content: await readSummary(p.summaryPath) }],
    });
  } catch (e) {
    await recordAudit(orgId, actor, 'dossier.envoi_echec', { procedureId, erreur: (e as Error).message });
    return false;
  }
  await prisma.procedure.update({ where: { id: procedureId }, data: { bailiffMailedAt: now } });
  if (copyToBoss && boss) {
    const copy = [
      'Bonjour,',
      `Votre dossier pour la facture ${p.invoice.number} (${p.invoice.client.name}) a été transmis à ${p.bailiff.name}, ${p.bailiff.office}.`,
      'Les relances automatiques sont arrêtées sur cette facture. Notez sur la fiche les étapes que le commissaire de justice vous communique.',
      `Voir la facture : ${appUrl(`/factures/${p.invoiceId}`)}`,
      SIGN_OFF,
    ].join('\n\n');
    try {
      await transport.send({ to: boss, fromName: 'Créancia', subject: `Dossier transmis : facture ${p.invoice.number}`, text: copy, html: textToHtml(copy) });
    } catch (e) {
      await recordAudit(orgId, actor, 'dossier.copie_echec', { procedureId, erreur: (e as Error).message });
    }
  }
  return true;
}



async function readSummary(p: string): Promise<Buffer> {
  const { readFile } = await import('node:fs/promises');
  return readFile(p);
}

/** Délai pendant lequel un second clic sur « Renvoyer » ne renvoie rien. */
const RESEND_GUARD_MS = 2 * 60 * 1000;

/** Motif qui interdit de renvoyer ce dossier, relu en base, ou null. */
export async function dossierResendBlocker(p: { invoiceId: string; sentAt: Date }): Promise<string | null> {
  const [s, disputes] = await Promise.all([
    loadInvoiceState(p.invoiceId),
    prisma.dispute.count({ where: { invoiceId: p.invoiceId, createdAt: { gt: p.sentAt } } }),
  ]);
  return resendBlocker({ outstanding: s ? outstandingOf(s) : 0, contested: !!s?.contested, disputedSince: disputes > 0 });
}

export type ResendResult = { ok: true; already: boolean } | { ok: false; error: string };

/** Renvoie l'e-mail au commissaire avec un lien neuf (valable 30 jours). Un double clic n'envoie qu'une fois. */
export async function resendDossier(
  orgId: string, procedureId: string, actor: string, opts: { now: Date; transport?: MailTransport },
): Promise<ResendResult> {
  const p = await prisma.procedure.findFirst({ where: { id: procedureId, organisationId: orgId, ...OPEN } });
  if (!p) return { ok: false, error: 'Procédure introuvable.' };
  return withInvoiceLock(p.invoiceId, async (): Promise<ResendResult> => {
    const fresh = await prisma.procedure.findUniqueOrThrow({ where: { id: procedureId } });
    const blocked = await dossierResendBlocker(fresh);
    if (blocked) return { ok: false, error: blocked };
    if (fresh.bailiffMailedAt && opts.now.getTime() - fresh.bailiffMailedAt.getTime() < RESEND_GUARD_MS) {
      return { ok: true, already: true };
    }
    const sent = await mailDossier(orgId, procedureId, actor, opts.now, () => opts.transport ?? getTransport(), false);
    if (!sent) return { ok: false, error: "L'e-mail au commissaire de justice n'a pas pu partir : réessayez dans quelques minutes." };
    await recordAudit(orgId, actor, 'dossier.renvoye', { procedureId });
    return { ok: true, already: false };
  });
}

/** Archive préparée à la volée pour que le dirigeant la relise avant l'envoi. */
export async function downloadOwnArchive(orgId: string, invoiceId: string, actor: string, today: ISODate, bailiffId?: string): Promise<Buffer> {
  const bailiff = await pickBailiff(orgId, bailiffId);
  const { zip } = await buildDossier(orgId, invoiceId, today, bailiff ? { name: bailiff.name, office: bailiff.office } : null);
  await recordAudit(orgId, actor, 'dossier.telecharge_dirigeant', { invoiceId });
  return zip;
}

/** Étape de suivi saisie par le dirigeant. */
export async function addProcedureEvent(
  orgId: string, procedureId: string, input: { status: ProcedureStatus; date: ISODate; note: string }, actor: string, today: ISODate,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const p = await prisma.procedure.findFirst({
    where: { id: procedureId, organisationId: orgId },
    include: { events: { orderBy: { date: 'desc' }, take: 1 } },
  });
  if (!p) return { ok: false, error: 'Procédure introuvable.' };
  const error = checkProcedureEvent(p.status, input.status, input.date, p.events[0]?.date ?? '0000-00-00', today);
  if (error) return { ok: false, error };
  if (input.status === 'REGLEE') {
    const view = await getInvoiceView(orgId, p.invoiceId, today);
    if (view.outstanding > 0) return { ok: false, error: "Enregistrez d'abord le paiement reçu." };
  }
  const closed = CLOSED_STATUSES.includes(input.status);
  await prisma.$transaction([
    prisma.procedureEvent.create({
      data: { procedureId, status: input.status, date: input.date, note: input.note.trim().slice(0, 500), createdBy: actor },
    }),
    prisma.procedure.update({ where: { id: procedureId }, data: { status: input.status, closedAt: closed ? new Date() : null } }),
  ]);
  await recordAudit(orgId, actor, 'procedure.etape', { procedureId, statut: input.status, date: input.date });
  return { ok: true };
}
