import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { composeMessage, renderTemplate } from '@/domain/compose';
import { daysBetween, todayParis } from '@/domain/dates';
import { MissingRateError } from '@/domain/penalties';
import { BLOCK_LABELS, requiresApproval } from '@/domain/reminder-rules';
import { selectStep, type StepKind } from '@/domain/scenario';
import type { ISODate, RatePeriod } from '@/domain/types';
import { Prisma } from '@/generated/prisma/client';
import { defaultDraft, writeBody, type DraftFn } from '@/server/ai/writer';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { getTransport, type MailTransport } from '@/server/mail/transport';
import { getRates } from '@/server/repos/rates';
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
}

export interface TickOptions {
  today: ISODate;
  now?: Date;
  transport?: MailTransport;
  draft?: DraftFn | null;
}

const ACTOR = 'creancia';
/** Jours laissés au dirigeant pour valider un message avant de le reporter. */
export const APPROVAL_DAYS = 3;

function composeFor(s: InvoiceState, m: { kind: StepKind; subject: string; body: string }, today: ISODate, rates: RatePeriod[]) {
  const org = s.organisation;
  return composeMessage({
    kind: m.kind,
    subject: m.subject,
    body: m.body,
    asOf: today,
    invoice: { number: s.number, issueDate: s.issueDate, dueDate: s.dueDate, outstanding: outstandingOf(s) },
    charges: chargesFor(s, m.kind, today, rates),
    org: { name: org.name, siren: org.siren, address: org.address, iban: org.iban ?? '', bic: org.bic, signature: org.signature },
  });
}

/** Passe un message d'un état à un autre seulement s'il y est encore : protège des exécutions concurrentes. */
async function transition(id: string, from: Prisma.MessageWhereInput['status'], data: Prisma.MessageUpdateManyMutationInput) {
  const r = await prisma.message.updateMany({ where: { id, status: from }, data });
  return r.count === 1;
}

async function sendDue(today: ISODate, now: Date, transport: MailTransport, rates: RatePeriod[], report: TickReport) {
  const due = await prisma.message.findMany({
    where: {
      plannedFor: { lte: today },
      OR: [{ status: 'PLANIFIE', noticeDate: { not: null, lt: today } }, { status: 'APPROUVE' }],
    },
    orderBy: { createdAt: 'asc' },
  });
  for (const msg of due) {
    if (!(await transition(msg.id, msg.status, { status: 'ENVOI_EN_COURS' }))) continue;
    const s = await loadInvoiceState(msg.invoiceId);
    const block = s ? blockFor(s) : 'SOLDEE';
    if (!s || block) {
      await prisma.message.update({ where: { id: msg.id }, data: { status: 'ANNULE', cancelReason: BLOCK_LABELS[block!] } });
      await recordAudit(msg.organisationId, ACTOR, 'relance.annulee', { messageId: msg.id, motif: block });
      report.cancelled++;
      continue;
    }
    let composed;
    try {
      composed = composeFor(s, msg, today, rates);
    } catch (e) {
      if (!(e instanceof MissingRateError)) throw e;
      await prisma.message.update({ where: { id: msg.id }, data: { status: 'ANNULE', cancelReason: BLOCK_LABELS.TAUX_MANQUANT } });
      report.cancelled++;
      continue;
    }
    try {
      const { id } = await transport.send({
        to: s.client.email!.trim(),
        fromName: `${s.organisation.name} (via Créancia)`,
        replyTo: s.organisation.replyToEmail ?? bossEmail(s) ?? undefined,
        subject: composed.subject,
        text: composed.text,
        html: composed.html,
      });
      await prisma.message.update({
        where: { id: msg.id },
        data: { status: 'ENVOYE', text: composed.text, html: composed.html, sentAt: now, providerId: id },
      });
      await saveAsProof(s, msg.id, msg.kind, s.client.email!, composed, today, now);
      await recordAudit(msg.organisationId, ACTOR, 'relance.envoyee', { messageId: msg.id, invoiceId: s.id, etape: msg.kind });
      report.sent++;
    } catch (e) {
      await prisma.message.update({ where: { id: msg.id }, data: { status: 'ECHEC', error: (e as Error).message.slice(0, 500) } });
      await recordAudit(msg.organisationId, ACTOR, 'relance.echec', { messageId: msg.id, erreur: (e as Error).message });
      report.failed++;
    }
  }
}

async function saveAsProof(
  s: InvoiceState, messageId: string, kind: StepKind, to: string, c: { subject: string; text: string }, today: ISODate, now: Date,
) {
  const dir = path.join(process.env.UPLOAD_DIR ?? './uploads', s.organisationId);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `relance-${messageId}.txt`);
  await writeFile(filePath, `À : ${to}\nObjet : ${c.subject}\nEnvoyé le : ${now.toISOString()}\n\n${c.text}\n`);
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
    const steps = s.organisation.scenario!.steps;
    const choice = selectStep({
      steps,
      dueDate: s.dueDate,
      today,
      consumed: s.messages.map((m) => ({ stepId: m.stepId, plannedFor: m.plannedFor })),
    });
    if (!choice) continue;
    const step = steps.find((x) => x.id === choice.stepId)!;
    const org = s.organisation;
    const vars = { client: s.client.name, entreprise: org.name, facture: s.number };
    const subject = renderTemplate(step.subjectTemplate, vars);

    try {
      chargesFor(s, step.kind, today, rates); // les sommes doivent être calculables avant de rédiger
    } catch (e) {
      if (!(e instanceof MissingRateError)) throw e;
      const already = await prisma.auditEvent.findFirst({
        where: { organisationId: orgId, action: 'relance.taux_manquant', createdAt: { gte: new Date(`${today}T00:00:00Z`) } },
      });
      if (!already) await recordAudit(orgId, ACTOR, 'relance.taux_manquant', { invoiceId: s.id, semestre: e.semesterStart });
      continue;
    }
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
    const composed = composeFor(s, { kind: step.kind, subject, body: written.body }, today, rates);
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
      const to = bossEmail(s);
      if (to) {
        try {
          await sendApprovalRequest(transport, to, {
            messageId: created.id, kind: step.kind, clientName: s.client.name, invoiceNumber: s.number, subject, preview: composed.text,
          });
        } catch (e) {
          await recordAudit(orgId, ACTOR, 'validation.echec_envoi', { messageId: created.id, erreur: (e as Error).message });
        }
      }
    } else {
      report.planned++;
    }
  }
}

async function sendNotices(orgId: string, today: ISODate, transport: MailTransport) {
  const pending = await prisma.message.findMany({
    where: { organisationId: orgId, status: 'PLANIFIE', noticeDate: null },
    include: { invoice: { include: { client: true, payments: true } } },
    orderBy: { createdAt: 'asc' },
  });
  if (!pending.length) return;
  const boss = await prisma.user.findFirst({ where: { organisationId: orgId }, orderBy: { email: 'asc' } });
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
  const report: TickReport = { planned: 0, awaitingApproval: 0, sent: 0, cancelled: 0, failed: 0, postponed: 0 };

  await sendDue(today, now, transport, rates, report);
  await postponeStale(today, report);
  const orgs = await prisma.scenario.findMany({ where: { activatedAt: { not: null } }, select: { organisationId: true } });
  for (const { organisationId } of orgs) {
    await planOrganisation(organisationId, today, now, transport, draft, rates, report);
    await sendNotices(organisationId, today, transport);
  }
  return report;
}
