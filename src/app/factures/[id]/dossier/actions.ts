'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { isValidISODate, todayParis } from '@/domain/dates';
import { PROCEDURE_STATUS_ORDER, confirmationError, type ProcedureStatus } from '@/domain/dossier';
import { prisma } from '@/server/db';
import { dossierErrorMessage } from '@/server/procedure/archive';
import { addProcedureEvent, resendDossier, sendDossier } from '@/server/procedure/service';
import { requireOrganisation } from '@/server/session';

const back = (invoiceId: string, key: string, msg: string) => `/factures/${invoiceId}/dossier?${key}=${encodeURIComponent(msg)}`;

/** Envoi du dossier au commissaire : clic explicite du dirigeant, case de confirmation cochée. */
export async function sendDossierAction(invoiceId: string, formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider');
  const own = await prisma.invoice.findFirst({ where: { id: invoiceId, organisationId: organisation.id }, select: { id: true } });
  if (!own) redirect('/');
  const bailiffId = String(formData.get('commissaire') ?? '') || undefined;
  // Le commissaire choisi reste affiché après une erreur.
  const retry = (msg: string) => back(invoiceId, 'erreur', msg) + (bailiffId ? `&commissaire=${encodeURIComponent(bailiffId)}` : '');
  const unconfirmed = confirmationError(formData.get('confirm'));
  if (unconfirmed) redirect(retry(unconfirmed));
  let target: string;
  try {
    const r = await sendDossier(organisation.id, invoiceId, user.email, { today: todayParis(), now: new Date(), bailiffId });
    target = r.ok ? `/factures/${invoiceId}?dossier=envoye` : retry(r.reasons.join(' '));
  } catch (e) {
    console.error('Envoi du dossier :', e);
    target = retry(dossierErrorMessage(e));
  }
  revalidatePath(`/factures/${invoiceId}`);
  revalidatePath('/');
  redirect(target);
}

async function ownProcedure(procedureId: string) {
  const ctx = await requireOrganisation('decider');
  const p = await prisma.procedure.findFirst({ where: { id: procedureId, organisationId: ctx.organisation.id }, select: { invoiceId: true } });
  if (!p) redirect('/');
  return { ...ctx, invoiceId: p.invoiceId };
}

export async function addProcedureEventAction(procedureId: string, formData: FormData): Promise<void> {
  const { user, organisation, invoiceId } = await ownProcedure(procedureId);
  const status = String(formData.get('status') ?? '') as ProcedureStatus;
  const date = String(formData.get('date') ?? '');
  let target = `/factures/${invoiceId}`;
  if (!PROCEDURE_STATUS_ORDER.includes(status)) target += `?procedure=${encodeURIComponent('Choisissez une étape.')}`;
  else if (!isValidISODate(date)) target += `?procedure=${encodeURIComponent('Date invalide.')}`;
  else {
    const r = await addProcedureEvent(organisation.id, procedureId, { status, date, note: String(formData.get('note') ?? '') }, user.email, todayParis());
    if (!r.ok) target += `?procedure=${encodeURIComponent(r.error)}`;
  }
  revalidatePath(`/factures/${invoiceId}`);
  revalidatePath('/');
  redirect(target);
}

export async function resendDossierAction(procedureId: string): Promise<void> {
  const { user, organisation, invoiceId } = await ownProcedure(procedureId);
  let result: string;
  try {
    const r = await resendDossier(organisation.id, procedureId, user.email, { now: new Date() });
    result = r.ok ? 'ok' : r.error;
  } catch (e) {
    console.error('Renvoi du dossier :', e);
    result = dossierErrorMessage(e);
  }
  revalidatePath(`/factures/${invoiceId}`);
  redirect(`/factures/${invoiceId}?renvoi=${encodeURIComponent(result)}`);
}
