import { DISPUTE_LABELS } from '@/domain/dispute';
import { addDays, addYears } from '@/domain/dates';
import type { BlockReason } from '@/domain/reminder-rules';
import { MIN_GAP_DAYS, STEP_ORDER, type StepKind } from '@/domain/scenario';
import type { ISODate } from '@/domain/types';
import { prisma } from '@/server/db';
import { blockFor, loadInvoiceState } from './state';

const maxDate = (a: ISODate, b: ISODate) => (a > b ? a : b);

export async function getReminderStatus(orgId: string, invoiceId: string, today: ISODate) {
  const s = await loadInvoiceState(invoiceId);
  if (!s || s.organisationId !== orgId) throw new Error('Facture introuvable');
  const block: BlockReason | null = blockFor(s);
  const messages = await prisma.message.findMany({ where: { invoiceId }, orderBy: { createdAt: 'desc' } });

  let next: { kind: StepKind; plannedFor: ISODate } | null = null;
  if (!block && !messages.some((m) => ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE', 'ENVOI_EN_COURS'].includes(m.status))) {
    const steps = s.organisation.scenario?.steps ?? [];
    const consumed = new Set(messages.map((m) => m.stepId));
    const maxOffset = Math.max(-Infinity, ...steps.filter((x) => consumed.has(x.id)).map((x) => x.offsetDays));
    const last = messages.map((m) => m.plannedFor).sort().at(-1);
    const candidate = steps
      .filter((x) => x.enabled && !consumed.has(x.id) && x.offsetDays > maxOffset)
      .sort((a, b) => STEP_ORDER.indexOf(a.kind) - STEP_ORDER.indexOf(b.kind))[0];
    if (candidate) {
      let date = maxDate(addDays(s.dueDate, candidate.offsetDays), addDays(today, 1));
      if (last) date = maxDate(date, addDays(last, MIN_GAP_DAYS));
      next = { kind: candidate.kind, plannedFor: date };
    }
  }
  return { block, next, messages };
}

export type MessageRow = Awaited<ReturnType<typeof getReminderStatus>>['messages'][number];

/** Ce que le tableau de bord montre des relances. */
export async function getReminderDashboard(orgId: string, today: ISODate) {
  const scenario = await prisma.scenario.findUnique({ where: { organisationId: orgId } });
  const waiting = await prisma.message.findMany({
    where: { organisationId: orgId, status: { in: ['A_VALIDER', 'REPORTE'] } },
    include: { invoice: { include: { client: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const open = await prisma.invoice.findMany({
    where: { organisationId: orgId, contested: false, dueDate: { lt: today } },
    include: { payments: true, client: true },
  });
  // Prescription : cinq ans après l'échéance (même règle que l'orientation de la facture).
  const prescriptionCandidates = await prisma.invoice.findMany({
    where: {
      organisationId: orgId,
      dueDate: { gte: addYears(today, -5), lte: addYears(addDays(today, 90), -5) },
      procedures: { none: { status: { notIn: ['REGLEE', 'ABANDONNEE'] } } },
    },
    include: { payments: true, client: true },
    orderBy: { dueDate: 'asc' },
  });
  const prescriptionSoon = prescriptionCandidates
    .filter((i) => i.amountTtc > i.payments.reduce((s, p) => s + p.amount, 0))
    .map((i) => ({ invoiceId: i.id, clientName: i.client.name, number: i.number, prescriptionDate: addYears(i.dueDate, 5) }));
  const missingEmail = open.filter(
    (i) => i.amountTtc > i.payments.reduce((s, p) => s + p.amount, 0) && !i.client.email?.trim(),
  ).length;
  // Paiement partiel reçu depuis la dernière reprise : les relances sont arrêtées jusqu'à ce que le dirigeant les reprenne.
  const partlyPaid = await prisma.invoice.findMany({
    where: {
      organisationId: orgId, contested: false, remindersPaused: false, dueDate: { lt: today },
      paymentPlans: { none: { status: { in: ['ACCEPTE', 'EN_ATTENTE'] } } },
      procedures: { none: { status: { notIn: ['REGLEE', 'ABANDONNEE'] } } },
    },
    include: { payments: true, client: true },
    orderBy: { dueDate: 'asc' },
  });
  const stoppedByPartialPayment = partlyPaid
    .map((i) => ({ i, paid: i.payments.reduce((n, p) => n + p.amount, 0) }))
    .filter(({ i, paid }) => paid > i.remindersResumedPaid && paid < i.amountTtc)
    .map(({ i, paid }) => ({ invoiceId: i.id, clientName: i.client.name, number: i.number, outstanding: i.amountTtc - paid }));
  const [plans, disputes] = await Promise.all([
    prisma.paymentPlan.findMany({
      where: { organisationId: orgId, status: 'EN_ATTENTE' },
      include: { invoice: { include: { client: true } } },
      orderBy: { proposedAt: 'asc' },
    }),
    prisma.dispute.findMany({
      where: { organisationId: orgId, status: 'OUVERT' },
      include: { invoice: { include: { client: true } } },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  return {
    active: !!scenario?.activatedAt,
    plansToReview: plans.map((p) => ({ planId: p.id, invoiceId: p.invoiceId, clientName: p.invoice.client.name, number: p.invoice.number })),
    openDisputes: disputes.map((d) => ({
      disputeId: d.id, invoiceId: d.invoiceId, clientName: d.invoice.client.name, number: d.invoice.number, reason: DISPUTE_LABELS[d.reason],
    })),
    toValidate: waiting.map((m) => ({
      messageId: m.id,
      invoiceId: m.invoiceId,
      clientName: m.invoice.client.name,
      number: m.invoice.number,
      kind: m.kind,
      status: m.status,
    })),
    missingEmail,
    prescriptionSoon,
    stoppedByPartialPayment,
  };
}
