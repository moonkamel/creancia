import { addDays, todayParis } from '@/domain/dates';
import { MIN_GAP_DAYS } from '@/domain/scenario';
import type { ISODate } from '@/domain/types';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { withInvoiceLock } from '@/server/lock';
import { addPayment } from '@/server/repos/invoices';
import { outstandingOf, loadInvoiceState, totalPaid } from './state';

export type DecisionResult = { ok: true } | { ok: false; reason: string };

const PENDING = ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] as const;
const NOT_PENDING: DecisionResult = { ok: false, reason: "Ce message n'est plus en attente : il a déjà été envoyé ou annulé." };

export async function approveMessage(messageId: string, actor: string, today: ISODate): Promise<DecisionResult> {
  const m = await prisma.message.findUnique({ where: { id: messageId } });
  if (!m || !['A_VALIDER', 'REPORTE', 'ECHEC'].includes(m.status)) return NOT_PENDING;
  // Une validation tardive respecte l'écart minimal avec le dernier message réellement envoyé.
  const last = await prisma.message.findFirst({
    where: { invoiceId: m.invoiceId, status: 'ENVOYE', sentAt: { not: null }, id: { not: m.id } },
    orderBy: { sentAt: 'desc' },
  });
  const plannedFor = [m.plannedFor, today, last ? addDays(todayParis(last.sentAt!), MIN_GAP_DAYS) : today].sort().at(-1)!;
  const r = await prisma.message.updateMany({
    where: { id: messageId, status: m.status },
    data: { status: 'APPROUVE', plannedFor, attempts: 0, error: null, decidedAt: new Date(), decidedBy: actor },
  });
  if (r.count !== 1) return NOT_PENDING;
  await recordAudit(m.organisationId, actor, 'relance.approuvee', { messageId });
  return { ok: true };
}

export async function refuseMessage(messageId: string, actor: string): Promise<DecisionResult> {
  const m = await prisma.message.findUnique({ where: { id: messageId } });
  if (!m) return NOT_PENDING;
  const r = await prisma.message.updateMany({
    where: { id: messageId, status: { in: [...PENDING] } },
    data: { status: 'ANNULE', cancelReason: "Refusé par l'entreprise", decidedAt: new Date(), decidedBy: actor },
  });
  if (r.count !== 1) return NOT_PENDING;
  await recordAudit(m.organisationId, actor, 'relance.refusee', { messageId });
  return { ok: true };
}

/** « Cette facture est déjà payée » : enregistre le solde comme payé ce jour et annule tout envoi en attente. */
export async function markPaidFromMessage(messageId: string, actor: string, today: ISODate): Promise<DecisionResult> {
  const m = await prisma.message.findUnique({ where: { id: messageId } });
  if (!m) return NOT_PENDING;
  // Sous le verrou de la facture, comme l'envoi : un envoi en cours finit avant, un envoi suivant voit le paiement.
  return withInvoiceLock(m.invoiceId, async () => {
    const s = await loadInvoiceState(m.invoiceId);
    if (!s) return NOT_PENDING;
    const remaining = outstandingOf(s);
    if (remaining > 0) await addPayment(s.id, { date: today, amount: remaining }, 'MANUEL');
    await prisma.message.updateMany({
      where: { invoiceId: s.id, status: { in: [...PENDING] } },
      data: { status: 'ANNULE', cancelReason: 'Facture déclarée payée', decidedAt: new Date(), decidedBy: actor },
    });
    await recordAudit(m.organisationId, actor, 'facture.declaree_payee', { invoiceId: s.id, montant: remaining });
    return { ok: true } as const;
  });
}

/** Pause ou reprise. À la reprise, les paiements déjà reçus ne bloquent plus les relances. */
export async function setPaused(orgId: string, invoiceId: string, paused: boolean, actor: string): Promise<void> {
  const s = await loadInvoiceState(invoiceId);
  if (!s || s.organisationId !== orgId) throw new Error('Facture introuvable');
  await prisma.invoice.update({
    where: { id: invoiceId },
    data: paused ? { remindersPaused: true } : { remindersPaused: false, remindersResumedPaid: totalPaid(s) },
  });
  await recordAudit(orgId, actor, paused ? 'relances.pause' : 'relances.reprise', { invoiceId });
}
