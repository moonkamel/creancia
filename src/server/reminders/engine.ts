import { orgDir } from '@/server/storage';
import { findBoss } from '@/server/boss';
import { InvoiceBusyError, withInvoiceLock } from '@/server/lock';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { composeMessage, renderTemplate } from '@/domain/compose';
import { daysBetween, todayParis } from '@/domain/dates';
import { MissingRateError, type LateCharges } from '@/domain/penalties';
import { BLOCK_LABELS, requiresApproval, type BlockReason } from '@/domain/reminder-rules';
import { selectStep, type StepKind } from '@/domain/scenario';
import type { ISODate, RatePeriod } from '@/domain/types';
import { Prisma, type MessageStatus } from '@/generated/prisma/client';
import { defaultDraft, writeBody, type DraftFn } from '@/server/ai/writer';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { UncertainSendError, getTransport, type MailTransport } from '@/server/mail/transport';
import type { LetterProvider } from '@/server/letters/mysendingbox';
import { followLetters } from '@/server/letters/letters';
import { sendReminderSms } from '@/server/sms/send';
import { getSmsTransport, type SmsTransport } from '@/server/sms/transport';
import { getRates } from '@/server/repos/rates';
import { debtorLink } from '@/server/tokens';
import { checkPlans } from '@/server/debtor/company';
import { getGateway, type PaymentGateway } from '@/server/payments/gateway';
import { syncStripe } from '@/server/payments/record';
import { alertStaleSources, staleSources } from '@/server/payments/freshness';
import { getBankProvider } from '@/server/bank/bridge';
import type { BankProvider } from '@/server/bank/provider';
import { syncBanks } from '@/server/bank/sync';
import type { InvoicingProvider } from '@/server/invoicing/provider';
import { syncInvoicing } from '@/server/invoicing/sync';
import { checkCollectiveProcedures, type BodaccReport } from '@/server/bodacc';
import { sendApprovalRequest, sendDailyNotice, type NoticeLine } from './notify';
import {
  blockFor, bossEmail, chargesFor, loadInvoiceState, loadOrgInvoiceStates, outstandingOf, type InvoiceState,
} from './state';

export interface TickReport {
  planned: number;
  awaitingApproval: number;
  sent: number;
  cancelled: number;
  failed: number;
  postponed: number;
  plansBroken: number;
  /** Messages dus retenus : paiements pas relus récemment, ou facture occupée. */
  deferred: number;
  /** Contrôle hebdomadaire des procédures collectives au BODACC. */
  bodacc: BodaccReport;
  /** SMS partis en complément d'une relance. */
  sms: number;
}

export interface TickOptions {
  today: ISODate;
  now?: Date;
  transport?: MailTransport;
  draft?: DraftFn | null;
  /** Passerelle de paiement ; par défaut celle du serveur (absente sans clé Stripe). */
  gateway?: PaymentGateway | null;
  /** Accès bancaire ; par défaut celui du serveur (absent sans clés Bridge). */
  bank?: BankProvider | null;
  /** Accès au logiciel de facturation à partir du jeton d'une entreprise ; par défaut Pennylane. */
  invoicing?: (token: string) => InvoicingProvider;
  /** Envoi de SMS ; par défaut celui du serveur (absent sans SMS_TRANSPORT). */
  sms?: SmsTransport | null;
  /** Suivi des recommandés à partir de la clé d'une entreprise ; par défaut MySendingBox. */
  letters?: (key: string) => LetterProvider;
  /** Accès au BODACC ; par défaut `fetch`, sauf si CREANCIA_BODACC=off (tests). */
  fetchImpl?: typeof fetch;
}

const ACTOR = 'creancia';
const IN_FLIGHT: MessageStatus[] = ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE', 'ENVOI_EN_COURS'];
const hasCharges = (c: LateCharges | null) => !!c && (c.penalties > 0 || c.indemnity > 0);
/** Jours laissés au dirigeant pour valider un message avant de le reporter. */
export const APPROVAL_DAYS = 3;

function composeFor(s: InvoiceState, m: { kind: StepKind; subject: string; body: string; aiUsed: boolean }, today: ISODate, rates: RatePeriod[]) {
  const org = s.organisation;
  return composeMessage({
    kind: m.kind,
    subject: m.subject,
    body: m.body,
    asOf: today,
    invoice: { number: s.number, issueDate: s.issueDate, dueDate: s.dueDate, outstanding: outstandingOf(s) },
    charges: chargesFor(s, m.kind, today, rates),
    commercialDebtor: s.client.commercant === 'OUI',
    debtorLink: debtorLink(s.id),
    aiUsed: m.aiUsed,
    onlinePayment: !!process.env.STRIPE_SECRET_KEY && !!org.stripeAccountId && org.stripeChargesEnabled,
    org: { name: org.name, siren: org.siren, address: org.address, iban: org.iban ?? '', bic: org.bic, signature: org.signature },
  });
}

/** Passe un message d'un état à un autre seulement s'il y est encore : protège des exécutions concurrentes. */
async function transition(id: string, from: Prisma.MessageWhereInput['status'], data: Prisma.MessageUpdateManyMutationInput) {
  const r = await prisma.message.updateMany({ where: { id, status: from }, data });
  return r.count === 1;
}

async function sendDue(today: ISODate, now: Date, transport: MailTransport, rates: RatePeriod[], report: TickReport) {
  await failInterrupted(now, report);
  const due = await prisma.message.findMany({
    where: {
      plannedFor: { lte: today },
      OR: [{ status: 'PLANIFIE', noticeDate: { not: null, lt: today } }, { status: 'APPROUVE' }],
    },
    orderBy: { createdAt: 'asc' },
  });
  const stale = await staleSources(now);
  for (const msg of due) {
    const sources = stale.get(msg.organisationId);
    if (sources) {
      // Paiements pas relus récemment (Stripe, banque ou facturation) : le message attend, il n'est pas annulé.
      report.deferred++;
      await alertStaleSources(msg.organisationId, sources, today, transport);
      continue;
    }
    if (!(await transition(msg.id, msg.status, { status: 'ENVOI_EN_COURS', claimedAt: now }))) continue;
    try {
      // Sous le verrou de la facture : un paiement déclaré pendant ce temps est vu avant l'envoi, ou attend sa fin.
      await withInvoiceLock(msg.invoiceId, () => sendOne(msg, today, now, transport, rates, report));
    } catch (e) {
      if (e instanceof InvoiceBusyError) {
        // Facture occupée : rien n'est parti, le message reprend sa place pour le passage suivant.
        await prisma.message.updateMany({ where: { id: msg.id, status: 'ENVOI_EN_COURS' }, data: { status: msg.status, claimedAt: null } });
        report.deferred++;
        continue;
      }
      // Erreur imprévue (base, calcul) : le message ne doit pas rester « en cours ».
      await prisma.message.updateMany({
        where: { id: msg.id, status: 'ENVOI_EN_COURS' },
        data: { status: 'ECHEC', error: (e as Error).message.slice(0, 500) },
      });
      report.failed++;
    }
  }
}

/** Délai au-delà duquel un envoi resté « en cours » est considéré comme interrompu. */
const CLAIM_TIMEOUT_MS = 30 * 60 * 1000;

const CHECK_BEFORE_RESEND = "Vérifiez si votre client l'a reçu avant de le renvoyer.";

async function failInterrupted(now: Date, report: TickReport) {
  const r = await prisma.message.updateMany({
    where: { status: 'ENVOI_EN_COURS', claimedAt: { lt: new Date(now.getTime() - CLAIM_TIMEOUT_MS) } },
    data: { status: 'ECHEC', error: `Envoi interrompu. ${CHECK_BEFORE_RESEND}` },
  });
  report.failed += r.count;
}

/** Blocages que le dirigeant lève lui-même : l'étape prévue doit rester disponible. */
const RESUMABLE_BLOCKS: BlockReason[] = ['RELANCES_INACTIVES', 'PAUSE', 'VIREMENT_A_CONFIRMER'];

async function sendOne(
  msg: { id: string; invoiceId: string; organisationId: string; status: MessageStatus; kind: StepKind; subject: string; body: string; attempts: number; aiUsed: boolean },
  today: ISODate, now: Date, transport: MailTransport, rates: RatePeriod[], report: TickReport,
) {
  const s = await loadInvoiceState(msg.invoiceId);
  const block = s ? blockFor(s) : 'SOLDEE';
  const postponed = !!s && !block && msg.kind !== 'RAPPEL' && s.dueDate >= today;
  if (s && (postponed || (block && RESUMABLE_BLOCKS.includes(block)))) {
    // Arrêt réversible choisi par le dirigeant, ou échéance repoussée depuis : le message est retiré pour que
    // l'étape soit replanifiée (préavis compris) le moment venu, au lieu d'être consommée.
    await prisma.message.delete({ where: { id: msg.id } });
    await recordAudit(msg.organisationId, ACTOR, 'relance.retiree', { messageId: msg.id, invoiceId: msg.invoiceId, motif: block ?? 'ECHEANCE_REPOUSSEE' });
    report.cancelled++;
    return;
  }
  if (!s || block) {
    await prisma.message.update({ where: { id: msg.id }, data: { status: 'ANNULE', cancelReason: BLOCK_LABELS[block!] } });
    await recordAudit(msg.organisationId, ACTOR, 'relance.annulee', { messageId: msg.id, motif: block });
    report.cancelled++;
    return;
  }
  let composed;
  try {
    composed = composeFor(s, msg, today, rates);
  } catch (e) {
    if (!(e instanceof MissingRateError)) throw e;
    await prisma.message.update({ where: { id: msg.id }, data: { status: 'ANNULE', cancelReason: BLOCK_LABELS.TAUX_MANQUANT } });
    report.cancelled++;
    return;
  }
  let providerId: string;
  try {
    ({ id: providerId } = await transport.send({
      to: s.client.email!.trim(),
      fromName: `${s.organisation.name} (via Créancia)`,
      replyTo: s.organisation.replyToEmail ?? bossEmail(s) ?? undefined,
      subject: composed.subject,
      text: composed.text,
      html: composed.html,
    }));
  } catch (e) {
    // Échec certain : nouvel essai aux passages suivants, puis ECHEC (le dirigeant peut alors renvoyer).
    // Issue incertaine : ECHEC tout de suite, pour ne pas envoyer deux fois la même relance.
    const attempts = msg.attempts + 1;
    const uncertain = e instanceof UncertainSendError;
    const giveUp = uncertain || attempts >= MAX_ATTEMPTS;
    const reason = (e as Error).message.slice(0, 400);
    await prisma.message.update({
      where: { id: msg.id },
      data: { status: giveUp ? 'ECHEC' : msg.status, attempts, claimedAt: null, error: uncertain ? `${reason}. ${CHECK_BEFORE_RESEND}` : reason },
    });
    await recordAudit(msg.organisationId, ACTOR, giveUp ? 'relance.echec' : 'relance.nouvel_essai', {
      messageId: msg.id, essai: attempts, erreur: (e as Error).message,
    });
    report.failed++;
    return;
  }
  // L'e-mail est parti : on l'enregistre comme envoyé avant toute autre écriture.
  await prisma.message.update({
    where: { id: msg.id },
    data: { status: 'ENVOYE', text: composed.text, html: composed.html, sentAt: now, providerId: providerId || null, error: null },
  });
  report.sent++;
  try {
    await saveAsProof(s, msg.id, msg.kind, s.client.email!, composed, today, now);
    await recordAudit(msg.organisationId, ACTOR, 'relance.envoyee', { messageId: msg.id, invoiceId: s.id, etape: msg.kind });
  } catch (e) {
    console.error(`[relances] preuve non enregistrée pour ${msg.id}`, e);
    await recordAudit(msg.organisationId, ACTOR, 'relance.preuve_echec', { messageId: msg.id, erreur: (e as Error).message }).catch(() => {});
  }
}

/** Nombre d'essais d'envoi avant de passer en ECHEC. */
export const MAX_ATTEMPTS = 3;

async function saveAsProof(
  s: InvoiceState, messageId: string, kind: StepKind, to: string, c: { subject: string; text: string }, today: ISODate, now: Date,
) {
  const dir = orgDir(s.organisationId);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `relance-${messageId}.txt`);
  // La copie peut être transmise à un tiers (commissaire de justice) : le lien personnel du client y est masqué.
  const text = c.text.replace(/\/d\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '/d/[lien personnel du client]');
  await writeFile(filePath, `À : ${to}\nObjet : ${c.subject}\nEnvoyé le : ${now.toISOString()}\n\n${text}\n`);
  await prisma.proofPiece.create({
    data: {
      invoiceId: s.id,
      type: kind === 'MISE_EN_DEMEURE' ? 'MISE_EN_DEMEURE' : 'RELANCE',
      filePath,
      originalName: `relance-${s.number}-${today}.txt`.replace(/[^A-Za-z0-9._-]/g, '_'),
      source: 'CREANCIA',
    },
  });
}

async function postponeStale(today: ISODate, report: TickReport) {
  const waiting = await prisma.message.findMany({ where: { status: 'A_VALIDER', approvalRequestedAt: { not: null } } });
  for (const m of waiting) {
    if (daysBetween(todayParis(m.approvalRequestedAt!), today) < APPROVAL_DAYS) continue;
    if (await transition(m.id, 'A_VALIDER', { status: 'REPORTE' })) {
      await recordAudit(m.organisationId, ACTOR, 'relance.reportee', { messageId: m.id });
      report.postponed++;
    }
  }
}

async function planOrganisation(orgId: string, today: ISODate, now: Date, transport: MailTransport, draft: DraftFn | null, rates: RatePeriod[], report: TickReport) {
  for (const s of await loadOrgInvoiceStates(orgId)) {
    if (blockFor(s)) continue;
    // Une étape à la fois : rien de nouveau tant qu'un message attend (validation, envoi, report).
    if (s.messages.some((m) => IN_FLIGHT.includes(m.status))) continue;
    const allSteps = s.organisation.scenario!.steps;
    const consumed = s.messages.map((m) => ({
      stepId: m.stepId,
      // L'écart minimal se compte depuis l'envoi réel, qui peut être postérieur à la date prévue.
      plannedFor: m.sentAt && todayParis(m.sentAt) > m.plannedFor ? todayParis(m.sentAt) : m.plannedFor,
    }));
    const select = (steps: typeof allSteps) => selectStep({ steps, dueDate: s.dueDate, today, consumed });

    let choice;
    try {
      choice = select(allSteps);
      // Sans pénalités ni indemnité à réclamer, la relance ferme (qui les annonce) est sautée.
      if (choice?.kind === 'RELANCE_FERME' && !hasCharges(chargesFor(s, 'RELANCE_FERME', today, rates))) {
        choice = select(allSteps.filter((x) => x.kind !== 'RELANCE_FERME'));
      }
      if (choice) chargesFor(s, choice.kind, today, rates); // les sommes doivent être calculables avant de rédiger
    } catch (e) {
      if (!(e instanceof MissingRateError)) throw e;
      const already = await prisma.auditEvent.findFirst({
        where: { organisationId: orgId, action: 'relance.taux_manquant', createdAt: { gte: new Date(`${today}T00:00:00Z`) } },
      });
      if (!already) await recordAudit(orgId, ACTOR, 'relance.taux_manquant', { invoiceId: s.id, semestre: e.semesterStart });
      continue;
    }
    if (!choice) continue;
    // Jamais de mise en demeure comme premier message reçu par le client.
    if (choice.kind === 'MISE_EN_DEMEURE' && !s.messages.some((m) => m.status === 'ENVOYE')) continue;
    const step = allSteps.find((x) => x.id === choice.stepId)!;
    const org = s.organisation;
    const vars = { client: s.client.name, entreprise: org.name, facture: s.number };
    const subject = renderTemplate(step.subjectTemplate, vars);
    const written = await writeBody(
      {
        kind: step.kind,
        tone: org.tone,
        templateBody: renderTemplate(step.bodyTemplate, vars),
        clientName: s.client.name,
        organisationName: org.name,
        daysLate: Math.max(0, daysBetween(s.dueDate, today)),
        previousMessages: s.messages.filter((m) => m.status === 'ENVOYE').length,
      },
      draft,
    );
    const needsApproval = requiresApproval(step.kind, s.amountTtc, org.approvalThresholdCents);
    const composed = composeFor(s, { kind: step.kind, subject, body: written.body, aiUsed: written.aiUsed }, today, rates);
    let created;
    try {
      created = await prisma.message.create({
        data: {
          organisationId: orgId,
          invoiceId: s.id,
          stepId: step.id,
          kind: step.kind,
          status: needsApproval ? 'A_VALIDER' : 'PLANIFIE',
          subject,
          body: written.body,
          text: composed.text,
          html: composed.html,
          aiUsed: written.aiUsed,
          requiresApproval: needsApproval,
          plannedFor: choice.plannedFor,
          approvalRequestedAt: needsApproval ? now : null,
        },
      });
    } catch (e) {
      // Une autre exécution a déjà planifié cette étape.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
      throw e;
    }
    await recordAudit(orgId, ACTOR, 'relance.planifiee', {
      messageId: created.id, invoiceId: s.id, etape: step.kind, ia: written.aiUsed, repli: written.fallbackReason,
    });
    if (needsApproval) {
      report.awaitingApproval++;
      await requestApproval(transport, bossEmail(s), orgId, {
        messageId: created.id, kind: step.kind, clientName: s.client.name, invoiceNumber: s.number, subject, preview: composed.text,
      });
    } else {
      report.planned++;
    }
  }
}

/**
 * Envoie la demande de validation au dirigeant. Si elle ne part pas, le délai de 3 jours ne court pas
 * (approvalRequestedAt remis à vide) et un passage suivant la renvoie.
 */
async function requestApproval(
  transport: MailTransport, to: string | null, orgId: string,
  m: { messageId: string; kind: StepKind; clientName: string; invoiceNumber: string; subject: string; preview: string },
) {
  try {
    if (!to) throw new Error("aucun utilisateur à prévenir dans l'entreprise");
    await sendApprovalRequest(transport, to, m);
  } catch (e) {
    await prisma.message.updateMany({ where: { id: m.messageId, status: 'A_VALIDER' }, data: { approvalRequestedAt: null } });
    await recordAudit(orgId, ACTOR, 'validation.echec_envoi', { messageId: m.messageId, erreur: (e as Error).message });
  }
}

async function resendApprovalRequests(orgId: string, now: Date, transport: MailTransport) {
  const unsent = await prisma.message.findMany({
    where: { organisationId: orgId, status: 'A_VALIDER', approvalRequestedAt: null },
    include: { invoice: { include: { client: true } } },
  });
  if (!unsent.length) return;
  const boss = await findBoss(orgId);
  for (const m of unsent) {
    // Réservation : une exécution concurrente ne renvoie pas la même demande.
    const { count } = await prisma.message.updateMany({
      where: { id: m.id, status: 'A_VALIDER', approvalRequestedAt: null }, data: { approvalRequestedAt: now },
    });
    if (count === 0) continue;
    await requestApproval(transport, boss?.email ?? null, orgId, {
      messageId: m.id, kind: m.kind, clientName: m.invoice.client.name, invoiceNumber: m.invoice.number, subject: m.subject, preview: m.text,
    });
  }
}

async function sendNotices(orgId: string, today: ISODate, transport: MailTransport) {
  const pending = await prisma.message.findMany({
    where: { organisationId: orgId, status: 'PLANIFIE', noticeDate: null },
    include: { invoice: { include: { client: true, payments: true } } },
    orderBy: { createdAt: 'asc' },
  });
  if (!pending.length) return;
  const boss = await findBoss(orgId);
  if (!boss) return;
  // On réserve d'abord, pour qu'une exécution concurrente n'envoie pas un second préavis.
  const claimed = [];
  for (const m of pending) if (await transition(m.id, 'PLANIFIE', { noticeDate: today })) claimed.push(m);
  if (!claimed.length) return;
  const lines: NoticeLine[] = claimed.map((m) => ({
    messageId: m.id,
    clientName: m.invoice.client.name,
    invoiceNumber: m.invoice.number,
    outstanding: Math.max(0, m.invoice.amountTtc - m.invoice.payments.reduce((s, p) => s + p.amount, 0)),
    kind: m.kind,
  }));
  try {
    await sendDailyNotice(transport, boss.email, lines);
  } catch (e) {
    await prisma.message.updateMany({ where: { id: { in: claimed.map((m) => m.id) }, noticeDate: today }, data: { noticeDate: null } });
    await recordAudit(orgId, ACTOR, 'preavis.echec_envoi', { erreur: (e as Error).message });
  }
}

/** Une exécution du pilote automatique : envois dus, reports, planification, préavis. Idempotente. */
export async function runReminderTick(opts: TickOptions): Promise<TickReport> {
  const today = opts.today;
  const now = opts.now ?? new Date();
  const transport = opts.transport ?? getTransport();
  const draft = opts.draft === undefined ? defaultDraft() : opts.draft;
  const rates = await getRates();
  const report: TickReport = { planned: 0, awaitingApproval: 0, sent: 0, cancelled: 0, failed: 0, postponed: 0, plansBroken: 0, deferred: 0, bodacc: { checked: 0, detected: 0, failed: 0 }, sms: 0 };

  const gateway = opts.gateway === undefined ? getGateway() : opts.gateway;
  if (gateway) await syncStripe(gateway, now, transport);
  // La banque avant la facturation : le virement réel, daté, prime sur un simple « payée ».
  const bank = opts.bank === undefined ? getBankProvider() : opts.bank;
  if (bank) await syncBanks(bank, now, transport);
  await syncInvoicing(now, opts.invoicing);
  if (opts.fetchImpl || process.env.CREANCIA_BODACC !== 'off') {
    try {
      report.bodacc = await checkCollectiveProcedures(today, now, { fetchImpl: opts.fetchImpl, transport });
    } catch (e) {
      // Le contrôle BODACC ne doit jamais empêcher les envois du jour.
      console.error('Contrôle BODACC interrompu :', (e as Error).message);
    }
  }
  await sendDue(today, now, transport, rates, report);
  const sms = opts.sms === undefined ? getSmsTransport() : opts.sms;
  if (sms) report.sms = (await sendReminderSms(now, sms)).sent;
  await followLetters(now, transport, opts.letters);
  await postponeStale(today, report);
  report.plansBroken = await checkPlans(today, transport, await staleSources(now));
  const orgs = await prisma.scenario.findMany({ where: { activatedAt: { not: null } }, select: { organisationId: true } });
  for (const { organisationId } of orgs) {
    await resendApprovalRequests(organisationId, now, transport);
    await planOrganisation(organisationId, today, now, transport, draft, rates, report);
    await sendNotices(organisationId, today, transport);
  }
  return report;
}
