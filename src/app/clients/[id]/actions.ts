'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ADDRESS_LINE, postalAddress } from '@/domain/letter';
import { normalizeMobile } from '@/domain/phone';
import type { CommercantStatus } from '@/domain/types';
import { prisma } from '@/server/db';
import { recordAudit } from '@/server/audit';
import { requireOrganisation } from '@/server/session';

export async function confirmClientCommercantAction(clientId: string, status: CommercantStatus): Promise<void> {
  const { user, organisation } = await requireOrganisation('suivre');
  if (!['OUI', 'NON'].includes(status)) throw new Error('Statut invalide');
  const res = await prisma.client.updateMany({ where: { id: clientId, organisationId: organisation.id }, data: { commercant: status } });
  if (res.count === 0) throw new Error('Client introuvable');
  await recordAudit(organisation.id, user.email, 'STATUT_CLIENT_CONFIRME', { clientId, status });
  revalidatePath('/', 'layout');
}

export type EmailState = { error: string | null; ok?: boolean };

export async function setClientEmailAction(clientId: string, _: EmailState, formData: FormData): Promise<EmailState> {
  const { user, organisation } = await requireOrganisation('suivre');
  const email = String(formData.get('email') ?? '').trim();
  if (!z.email().safeParse(email).success) return { error: "Cette adresse e-mail n'est pas valide." };
  const res = await prisma.client.updateMany({ where: { id: clientId, organisationId: organisation.id }, data: { email } });
  if (res.count === 0) return { error: 'Client introuvable.' };
  await recordAudit(organisation.id, user.email, 'EMAIL_CLIENT_MODIFIE', { clientId });
  revalidatePath('/', 'layout');
  return { error: null, ok: true };
}

export type ContactState = { error: string | null; field?: 'email' | 'phone' | 'address'; ok?: boolean };

/** Coordonnées utiles aux relances : e-mail, mobile (SMS) et adresse postale (recommandé). */
export async function saveContactAction(clientId: string, _: ContactState, formData: FormData): Promise<ContactState> {
  const { user, organisation } = await requireOrganisation('suivre');
  const get = (k: string) => String(formData.get(k) ?? '').trim();
  const email = get('email') || null;
  if (email && !z.email().safeParse(email).success) return { error: "Cette adresse e-mail n'est pas valide.", field: 'email' };
  const phone = get('phone') ? normalizeMobile(get('phone')) : null;
  if (get('phone') && !phone) return { error: 'Indiquez un numéro de mobile français (06 ou 07).', field: 'phone' };
  const address = { street: get('street'), postalCode: get('postalCode'), city: get('city') };
  if (Object.values(address).some(Boolean) && !postalAddress({ name: 'Client', ...address })) {
    return { error: `Adresse incomplète : il faut la rue, un code postal à 5 chiffres et la ville (${ADDRESS_LINE} caractères par ligne au plus).`, field: 'address' };
  }
  const { count } = await prisma.client.updateMany({ where: { id: clientId, organisationId: organisation.id }, data: { email, phone, ...address } });
  if (count === 0) return { error: 'Client introuvable.' };
  await recordAudit(organisation.id, user.email, 'COORDONNEES_CLIENT_MODIFIEES', { clientId });
  revalidatePath('/', 'layout');
  return { error: null, ok: true };
}
