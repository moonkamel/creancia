'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { recordAudit } from '@/server/audit';
import { renewInboundAddress } from '@/server/invoices/inbound';
import { connectStripe } from '@/server/payments/connect';
import { getGateway } from '@/server/payments/gateway';
import { parseFrenchAmount } from '@/server/import/csv';
import { chooseBailiff } from '@/server/repos/bailiffs';
import { SettingsError, updateSettings, type Tone } from '@/server/repos/settings';
import { getBankProvider } from '@/server/bank/bridge';
import { disconnectBank, startBankConnection } from '@/server/bank/sync';
import { connectInvoicing, disconnectInvoicing, syncInvoicingOrg } from '@/server/invoicing/sync';
import { connectLetters, disconnectLetters } from '@/server/letters/letters';
import { inviteMember, removeMember, revokeInvitation, switchCompany } from '@/server/members';
import type { MemberRole } from '@/domain/roles';
import { prisma } from '@/server/db';
import { requireOrganisation, requireUser } from '@/server/session';

export type SettingsState = { error: string | null; field?: string; ok?: boolean };

export async function saveSettingsAction(_: SettingsState, formData: FormData): Promise<SettingsState> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const get = (k: string) => String(formData.get(k) ?? '');
  let threshold: number;
  try {
    threshold = parseFrenchAmount(get('threshold'));
  } catch {
    return { error: 'Montant illisible.', field: 'approvalThresholdCents' };
  }
  try {
    await updateSettings(organisation.id, {
      iban: get('iban') || null,
      bic: get('bic') || null,
      signature: get('signature'),
      replyToEmail: get('replyToEmail') || null,
      approvalThresholdCents: threshold,
      tone: get('tone') as Tone,
      planMaxInstallments: Number.parseInt(get('planMaxInstallments'), 10),
    });
  } catch (e) {
    if (e instanceof SettingsError) return { error: e.message, field: e.field };
    throw e;
  }
  await recordAudit(organisation.id, user.email, 'REGLAGES_MODIFIES', {});
  revalidatePath('/reglages');
  return { error: null, ok: true };
}

/** Ouvre (ou reprend) la connexion du compte Stripe de l'entreprise. */
export async function connectStripeAction(formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const gateway = getGateway();
  if (!gateway) redirect('/reglages');
  const url = await connectStripe(organisation.id, user.email, gateway, process.env.AUTH_URL ?? 'http://localhost:3000');
  redirect(url);
}

/** Choix du commissaire de justice partenaire de l'entreprise. */
export async function chooseBailiffAction(formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const bailiffId = String(formData.get('bailiffId') ?? '') || null;
  try {
    await chooseBailiff(organisation.id, bailiffId);
  } catch {
    // Commissaire retiré de la liste entre l'affichage et l'envoi du formulaire.
    redirect('/reglages?commissaire=inconnu');
  }
  await recordAudit(organisation.id, user.email, 'commissaire.choisi', { bailiffId });
  redirect('/reglages?commissaire=ok');
}

export async function renewInboundAddressAction(formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  await renewInboundAddress(organisation.id);
  await recordAudit(organisation.id, user.email, 'ADRESSE_RECEPTION_CHANGEE', {});
  revalidatePath('/reglages');
}

export type FormState = { error: string | null; ok?: string };

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

async function readInvoicing(orgId: string): Promise<FormState> {
  const r = await syncInvoicingOrg(orgId, new Date());
  revalidatePath('/', 'layout');
  if ('error' in r) return { error: r.error };
  const parts = [plural(r.created, 'facture ajoutée', 'factures ajoutées'), plural(r.paid, 'règlement reçu', 'règlements reçus')];
  if (r.skipped) parts.push(`${plural(r.skipped, 'facture illisible', 'factures illisibles')} (montant, dates ou client manquants)`);
  return { error: null, ok: `Lecture terminée : ${parts.join(', ')}.` };
}

export async function connectInvoicingAction(_: FormState, formData: FormData): Promise<FormState> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const error = await connectInvoicing(organisation.id, String(formData.get('token') ?? '').trim(), user.email);
  return error ? { error } : readInvoicing(organisation.id);
}

export async function syncInvoicingAction(_: FormState, formData: FormData): Promise<FormState> {
  return readInvoicing((await requireOrganisation('decider', formData.get('entreprise'))).organisation.id);
}

export async function disconnectInvoicingAction(formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  await disconnectInvoicing(organisation.id, user.email);
  revalidatePath('/reglages');
}

export async function connectBankAction(formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const provider = getBankProvider();
  if (!provider) redirect('/reglages');
  let url: string;
  try {
    url = await startBankConnection(organisation.id, user.email, provider);
  } catch (e) {
    console.error('[banque] connexion :', (e as Error).message);
    redirect('/reglages?banque=indisponible#banque');
  }
  redirect(url);
}

export async function disconnectBankAction(formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const provider = getBankProvider();
  if (!provider) redirect('/reglages');
  try {
    await disconnectBank(organisation.id, user.email, provider);
  } catch (e) {
    console.error('[banque] déconnexion :', (e as Error).message);
    redirect('/reglages?banque=indisponible#banque');
  }
  redirect('/reglages?banque=deconnectee#banque');
}

export async function setSmsAction(enabled: boolean, formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  await prisma.organisation.update({ where: { id: organisation.id }, data: { smsEnabled: enabled } });
  await recordAudit(organisation.id, user.email, enabled ? 'sms.active' : 'sms.desactive', {});
  revalidatePath('/reglages');
}

export async function connectLettersAction(_: FormState, formData: FormData): Promise<FormState> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const error = await connectLetters(organisation.id, String(formData.get('token') ?? '').trim(), user.email);
  revalidatePath('/reglages');
  return error ? { error } : { error: null, ok: 'Clé enregistrée.' };
}

export async function disconnectLettersAction(formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  await disconnectLetters(organisation.id, user.email);
  revalidatePath('/reglages');
}

export async function inviteAction(_: FormState, formData: FormData): Promise<FormState> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const email = String(formData.get('email') ?? '').trim();
  const error = await inviteMember(organisation.id, { email, role: String(formData.get('role') ?? '') as MemberRole }, user.email);
  revalidatePath('/reglages');
  return error ? { error } : { error: null, ok: `Invitation envoyée à ${email}, valable 7 jours.` };
}

export async function revokeInvitationAction(id: string): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider');
  await revokeInvitation(organisation.id, id, user.email);
  revalidatePath('/reglages');
}

export async function removeMemberAction(userId: string, formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  await removeMember(organisation.id, userId, user.email);
  revalidatePath('/reglages');
}

/** Change l'entreprise affichée, parmi celles que la personne peut suivre. */
export async function switchCompanyAction(orgId: string): Promise<void> {
  const user = await requireUser();
  await switchCompany(user.id, orgId);
  revalidatePath('/', 'layout');
  redirect('/');
}
