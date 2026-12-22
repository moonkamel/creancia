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
import { requireOrganisation } from '@/server/session';

export type SettingsState = { error: string | null; field?: string; ok?: boolean };

export async function saveSettingsAction(_: SettingsState, formData: FormData): Promise<SettingsState> {
  const { user, organisation } = await requireOrganisation('decider');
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
export async function connectStripeAction(): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider');
  const gateway = getGateway();
  if (!gateway) redirect('/reglages');
  const url = await connectStripe(organisation.id, user.email, gateway, process.env.AUTH_URL ?? 'http://localhost:3000');
  redirect(url);
}

/** Choix du commissaire de justice partenaire de l'entreprise. */
export async function chooseBailiffAction(formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider');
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

export async function renewInboundAddressAction(): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider');
  await renewInboundAddress(organisation.id);
  await recordAudit(organisation.id, user.email, 'ADRESSE_RECEPTION_CHANGEE', {});
  revalidatePath('/reglages');
}
