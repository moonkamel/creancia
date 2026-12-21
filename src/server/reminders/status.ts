import { addDays } from '@/domain/dates';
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
  const missingEmail = open.filter(
    (i) => i.amountTtc > i.payments.reduce((s, p) => s + p.amount, 0) && !i.client.email?.trim(),
  ).length;
  return {
    active: !!scenario?.activatedAt,
    toValidate: waiting.map((m) => ({
      messageId: m.id,
      invoiceId: m.invoiceId,
      clientName: m.invoice.client.name,
      number: m.invoice.number,
      kind: m.kind,
      status: m.status,
    })),
    missingEmail,
  };
}
