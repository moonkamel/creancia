'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { DraftValues, ExistingInvoice } from '@/domain/draft';
import { defaultReader } from '@/server/ai/invoice-reader';
import { prisma } from '@/server/db';
import {
  attachDraft, confirmDraft, discardDraft, DraftError, existingInvoice, listDrafts, readDraft, receiveDraft, type DecisionResult, type ReceiveOutcome,
} from '@/server/invoices/drafts';
import { dismissInboundProblem } from '@/server/invoices/inbound';
import { requireOrganisation } from '@/server/session';

export type UploadResult = { draftId: string; outcome: ReceiveOutcome } | { error: string };
export type DecisionState = { error: string; exists?: ExistingInvoice };

/** Un fichier par appel : le navigateur les envoie un à un et suit chacun. */
export async function uploadInvoiceAction(formData: FormData): Promise<UploadResult> {
  const { user, organisation } = await requireOrganisation('suivre');
  if (formData.get('entreprise') !== organisation.id) return { error: "Vous avez changé d'entreprise dans un autre onglet : rechargez la page." };
  const file = formData.get('fichier');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choisissez un fichier.' };
  try {
    const result = await receiveDraft(
      organisation.id,
      { bytes: new Uint8Array(await file.arrayBuffer()), originalName: file.name, mimeType: file.type, source: 'DEPOT' },
      user.email,
    );
    if (result.outcome === 'NOUVELLE') await readDraft(result.draftId, { reader: defaultReader() });
    revalidatePath('/');
    return result;
  } catch (e) {
    if (e instanceof DraftError) return { error: e.message };
    console.error('Dépôt de facture :', (e as Error).message);
    return { error: "Ce fichier n'a pas pu être enregistré. Réessayez." };
  }
}

/** Facture à vérifier suivante, sinon la page indiquée. */
async function goNext(orgId: string, otherwise: string): Promise<never> {
  revalidatePath('/');
  const [next] = await listDrafts(orgId);
  redirect(next ? `/factures/a-verifier/${next.id}` : otherwise);
}

async function afterDecision(orgId: string, result: DecisionResult, number: string): Promise<DecisionState> {
  if ('invoiceId' in result) return goNext(orgId, `/factures/${result.invoiceId}`);
  const exists = await existingInvoice(orgId, number);
  return { error: result.error, ...(exists ? { exists } : {}) };
}

export async function confirmDraftAction(draftId: string, values: DraftValues, ack: boolean): Promise<DecisionState> {
  const { user, organisation } = await requireOrganisation('suivre');
  const result = await confirmDraft(organisation.id, draftId, values, ack === true, user.email);
  return afterDecision(organisation.id, result, String(values.number).trim());
}

export async function attachDraftAction(draftId: string, number: string, ack: boolean): Promise<DecisionState> {
  const { user, organisation } = await requireOrganisation('suivre');
  const result = await attachDraft(organisation.id, draftId, String(number), ack === true, user.email);
  return afterDecision(organisation.id, result, String(number).trim());
}

export async function discardDraftAction(draftId: string): Promise<void> {
  const { user, organisation } = await requireOrganisation('suivre');
  await discardDraft(organisation.id, draftId, user.email);
  await goNext(organisation.id, '/factures/a-verifier');
}

/** Lecture demandée par le dirigeant : document d'un expéditeur inconnu, ou lecture interrompue. */
export async function readDraftAction(draftId: string): Promise<void> {
  const { organisation } = await requireOrganisation('suivre');
  const own = await prisma.invoiceDraft.count({ where: { id: draftId, organisationId: organisation.id } });
  if (own) await readDraft(draftId, { reader: defaultReader(), allowAi: true });
  revalidatePath(`/factures/a-verifier/${draftId}`);
}

/** Le dirigeant a pris note d'un e-mail non traité. */
export async function dismissInboundProblemAction(emailId: string): Promise<void> {
  const { organisation } = await requireOrganisation('suivre');
  await dismissInboundProblem(organisation.id, emailId);
  revalidatePath('/');
  revalidatePath('/factures/a-verifier');
}
