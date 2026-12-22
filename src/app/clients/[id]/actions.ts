'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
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
