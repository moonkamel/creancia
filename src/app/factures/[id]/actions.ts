'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { isValidISODate, todayParis } from '@/domain/dates';
import type { ProofType } from '@/domain/proof';
import { detachPayment } from '@/server/bank/sync';
import type { Permission } from '@/domain/roles';
import { prisma } from '@/server/db';
import { recordAudit } from '@/server/audit';
import { decidePlan, resolveDispute } from '@/server/debtor/company';
import { InvoiceBusyError } from '@/server/lock';
import { recordManualPayment } from '@/server/repos/invoices';
import { approveMessage, refuseMessage, setPaused } from '@/server/reminders/decisions';
import { requireOrganisation } from '@/server/session';
import { saveUpload } from '@/server/storage';
import { parseFrenchAmount } from '@/server/import/csv';

const PROOF_TYPES = ['FACTURE', 'BON_COMMANDE', 'CGV', 'PREUVE_LIVRAISON', 'PREUVE_RECEPTION', 'RELANCE', 'MISE_EN_DEMEURE', 'AUTRE'] as const;

export type ActionState = { error: string | null; ok?: boolean };

async function ownInvoice(invoiceId: string) {
  const ctx = await requireOrganisation('suivre');
  const invoice = await prisma.invoice.findFirst({ where: { id: invoiceId, organisationId: ctx.organisation.id } });
  if (!invoice) throw new Error('Facture introuvable');
  return { ...ctx, invoice };
}

export async function addPaymentAction(invoiceId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  const { user, organisation, invoice } = await ownInvoice(invoiceId);
  const date = String(formData.get('date') ?? '');
  let amount: number;
  try {
    amount = parseFrenchAmount(String(formData.get('amount') ?? ''));
  } catch {
    return { error: 'Montant illisible.' };
  }
  if (amount <= 0) return { error: 'Le montant doit être positif.' };
  if (!isValidISODate(date)) return { error: 'Date invalide.' };
  let refused: string | null;
  try {
    refused = await recordManualPayment(invoice.id, { date, amount });
  } catch (e) {
    if (!(e instanceof InvoiceBusyError)) throw e;
    refused = e.message;
  }
  if (refused) return { error: refused };
  await recordAudit(organisation.id, user.email, 'PAIEMENT_AJOUTE', { invoiceId, date, amount });
  revalidatePath(`/factures/${invoiceId}`);
  revalidatePath('/');
  return { error: null, ok: true };
}

export async function addProofAction(invoiceId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  const { user, organisation, invoice } = await ownInvoice(invoiceId);
  const type = z.enum(PROOF_TYPES).safeParse(formData.get('type'));
  const file = formData.get('file');
  if (!type.success) return { error: 'Choisissez le type de pièce.' };
  if (!(file instanceof File) || file.size === 0) return { error: 'Choisissez un fichier.' };
  try {
    const saved = await saveUpload(organisation.id, file);
    await prisma.proofPiece.create({
      data: { invoiceId: invoice.id, type: type.data as ProofType, filePath: saved.path, originalName: saved.originalName, source: 'MANUEL' },
    });
    await recordAudit(organisation.id, user.email, 'PIECE_AJOUTEE', { invoiceId, type: type.data, name: saved.originalName });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath(`/factures/${invoiceId}`);
  revalidatePath('/');
  return { error: null, ok: true };
}

export async function setContestedAction(invoiceId: string, contested: boolean): Promise<void> {
  const { user, organisation, invoice } = await ownInvoice(invoiceId);
  await prisma.invoice.update({ where: { id: invoice.id }, data: { contested } });
  await recordAudit(organisation.id, user.email, contested ? 'FACTURE_CONTESTEE' : 'CONTESTATION_LEVEE', { invoiceId });
  revalidatePath(`/factures/${invoiceId}`);
  revalidatePath('/');
}

export async function setPausedAction(invoiceId: string, paused: boolean): Promise<void> {
  const { user, organisation } = await ownInvoice(invoiceId);
  await setPaused(organisation.id, invoiceId, paused, user.email);
  revalidatePath(`/factures/${invoiceId}`);
  revalidatePath('/');
}

async function ownMessage(messageId: string, permission: Permission) {
  const ctx = await requireOrganisation(permission);
  const message = await prisma.message.findFirst({ where: { id: messageId, organisationId: ctx.organisation.id } });
  if (!message) throw new Error('Message introuvable');
  return { ...ctx, message };
}

export async function decideMessageAction(messageId: string, decision: 'approve' | 'refuse'): Promise<void> {
  const { user, message } = await ownMessage(messageId, decision === 'approve' ? 'decider' : 'suivre');
  if (decision === 'approve') await approveMessage(messageId, user.email, todayParis());
  else await refuseMessage(messageId, user.email);
  revalidatePath(`/factures/${message.invoiceId}`);
  revalidatePath('/');
}

export async function decidePlanAction(planId: string, decision: 'accept' | 'refuse'): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider');
  const r = await decidePlan(organisation.id, planId, decision, user.email);
  const plan = await prisma.paymentPlan.findFirst({ where: { id: planId, organisationId: organisation.id }, select: { invoiceId: true } });
  if (plan) revalidatePath(`/factures/${plan.invoiceId}`);
  revalidatePath('/');
  if (!r.ok && plan) redirect(`/factures/${plan.invoiceId}?echeancier=${encodeURIComponent(r.reason)}`);
}

export async function detachPaymentAction(invoiceId: string, paymentId: string): Promise<void> {
  const { user, organisation } = await requireOrganisation('suivre');
  await detachPayment(organisation.id, paymentId, user.email);
  revalidatePath(`/factures/${invoiceId}`);
  revalidatePath('/');
}

export async function resolveDisputeAction(disputeId: string): Promise<void> {
  const { user, organisation } = await requireOrganisation('suivre');
  await resolveDispute(organisation.id, disputeId, user.email);
  const dispute = await prisma.dispute.findFirst({ where: { id: disputeId, organisationId: organisation.id }, select: { invoiceId: true } });
  if (dispute) revalidatePath(`/factures/${dispute.invoiceId}`);
  revalidatePath('/');
}
