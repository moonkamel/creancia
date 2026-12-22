import { addDays, todayParis } from '@/domain/dates';
import { PLAN_GRACE_DAYS, planProgress } from '@/domain/plan';
import type { ISODate } from '@/domain/types';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { getTransport, type MailTransport } from '@/server/mail/transport';
import { bossEmail, loadInvoiceState, outstandingOf, totalPaid } from '@/server/reminders/state';
import { notifyBossPlanBroken, notifyDebtorPlan } from './notify';

export type CompanyResult = { ok: true } | { ok: false; reason: string };

/** Le dirigeant accepte ou refuse un échéancier qui dépassait ses limites. */
export async function decidePlan(
  orgId: string,
  planId: string,
  decision: 'accept' | 'refuse',
  actor: string,
  transport: MailTransport = getTransport(),
  today: ISODate = todayParis(),
): Promise<CompanyResult> {
  const status = decision === 'accept' ? 'ACCEPTE' : 'REFUSE';
  if (decision === 'accept') {
    const pending = await prisma.paymentPlan.findFirst({ where: { id: planId, organisationId: orgId }, include: { installments: true } });
    if (pending) {
      const state = await loadInvoiceState(pending.invoiceId);
      if (!state || outstandingOf(state) <= 0 || state.contested) {
        return { ok: false, reason: 'Cette facture est réglée ou contestée : refusez cet échéancier.' };
      }
      const first = [...pending.installments].sort((a, b) => a.rank - b.rank)[0];
      if (first && addDays(first.dueDate, PLAN_GRACE_DAYS) < today) {
        return { ok: false, reason: 'La première mensualité proposée est déjà dépassée : refusez et recontactez votre client.' };
      }
    }
  }
  const { count } = await prisma.paymentPlan.updateMany({
    where: { id: planId, organisationId: orgId, status: 'EN_ATTENTE' },
    data: { status, decidedAt: new Date(), decidedBy: actor },
  });
  if (count === 0) return { ok: false, reason: 'Cet échéancier a déjà été traité.' };
  const plan = await prisma.paymentPlan.findUniqueOrThrow({ where: { id: planId }, include: { installments: { orderBy: { rank: 'asc' } } } });
  await recordAudit(orgId, actor, decision === 'accept' ? 'echeancier.accepte' : 'echeancier.refuse', { invoiceId: plan.invoiceId, planId });
  const s = await loadInvoiceState(plan.invoiceId);
  const to = s?.client.email?.trim();
  if (s && to) {
    try {
      await notifyDebtorPlan(
        transport,
        to,
        {
          orgName: s.organisation.name, clientName: s.client.name, invoiceId: s.id, invoiceNumber: s.number,
          installments: plan.installments, iban: s.organisation.iban, bic: s.organisation.bic,
        },
        status,
        s.organisation.replyToEmail ?? bossEmail(s) ?? undefined,
      );
    } catch (e) {
      await recordAudit(orgId, 'creancia', 'notification.echec', { quoi: 'echeancier.decision', erreur: (e as Error).message });
    }
  }
  return { ok: true };
}

/** Le dirigeant clôt un litige : la facture redevient relançable au passage suivant. */
export async function resolveDispute(orgId: string, disputeId: string, actor: string): Promise<CompanyResult> {
  const dispute = await prisma.dispute.findFirst({ where: { id: disputeId, organisationId: orgId } });
  if (!dispute) return { ok: false, reason: 'Litige introuvable.' };
  const { count } = await prisma.dispute.updateMany({
    where: { id: disputeId, status: 'OUVERT' },
    data: { status: 'RESOLU', resolvedAt: new Date(), resolvedBy: actor },
  });
  if (count === 0) return { ok: false, reason: 'Ce litige est déjà clos.' };
  const stillOpen = await prisma.dispute.count({ where: { invoiceId: dispute.invoiceId, status: 'OUVERT' } });
  if (stillOpen === 0) await prisma.invoice.update({ where: { id: dispute.invoiceId }, data: { contested: false } });
  await recordAudit(orgId, actor, 'litige.resolu', { invoiceId: dispute.invoiceId, disputeId });
  return { ok: true };
}

/** Clôt les échéanciers soldés et rompt ceux dont une mensualité est impayée. Renvoie le nombre de ruptures. */
export async function checkPlans(today: ISODate, transport: MailTransport = getTransport(), stale: ReadonlyMap<string, unknown> = new Map()): Promise<number> {
  const plans = await prisma.paymentPlan.findMany({ where: { status: 'ACCEPTE' }, include: { installments: true } });
  let broken = 0;
  for (const plan of plans) {
    const s = await loadInvoiceState(plan.invoiceId);
    if (!s) continue;
    const paid = totalPaid(s);
    const progress = planProgress({ installments: plan.installments, paidSinceStart: paid - plan.paidAtStart, today });
    if (progress === 'EN_COURS') continue;
    // Litige ouvert : le client conteste devoir la somme, on ne rompt pas l'échéancier tant qu'il n'est pas tranché.
    if (progress === 'ROMPU' && s.contested) continue;
    // Prélèvement en cours : la mensualité est peut-être déjà payée, on attend la réponse de la banque.
    if (progress === 'ROMPU' && s.sepaHolds.length > 0) continue;
    // Virement à confirmer, ou paiements pas relus récemment : la mensualité est peut-être arrivée.
    if (progress === 'ROMPU' && (s.bankTransactions.length > 0 || stale.has(plan.organisationId))) continue;
    const { count } = await prisma.paymentPlan.updateMany({ where: { id: plan.id, status: 'ACCEPTE' }, data: { status: progress } });
    if (count === 0) continue;
    if (progress === 'TERMINE') {
      await recordAudit(plan.organisationId, 'creancia', 'echeancier.termine', { invoiceId: plan.invoiceId, planId: plan.id });
      continue;
    }
    broken++;
    await prisma.invoice.update({ where: { id: plan.invoiceId }, data: { remindersResumedPaid: paid } });
    await recordAudit(plan.organisationId, 'creancia', 'echeancier.rompu', { invoiceId: plan.invoiceId, planId: plan.id, le: today });
    const boss = bossEmail(s);
    if (boss) {
      try {
        await notifyBossPlanBroken(transport, boss, { clientName: s.client.name, invoiceId: s.id, invoiceNumber: s.number });
      } catch (e) {
        await recordAudit(plan.organisationId, 'creancia', 'notification.echec', { quoi: 'echeancier.rompu', erreur: (e as Error).message });
      }
    }
  }
  return broken;
}
