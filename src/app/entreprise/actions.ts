'use server';

import { revalidatePath } from 'next/cache';
import { parseAddress } from '@/domain/letter';
import type { CommercantStatus } from '@/domain/types';
import { prisma } from '@/server/db';
import { recordAudit } from '@/server/audit';
import { requireOrganisation } from '@/server/session';

export async function confirmOrganisationCommercantAction(status: CommercantStatus, formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  if (status !== 'OUI' && status !== 'NON') throw new Error('Statut invalide');
  await prisma.organisation.update({ where: { id: organisation.id }, data: { commercant: status } });
  await recordAudit(organisation.id, user.email, 'STATUT_ENTREPRISE_CONFIRME', { status });
  revalidatePath('/', 'layout');
}

export type AddressState = { error: string | null; ok?: boolean };

export async function saveAddressAction(_: AddressState, formData: FormData): Promise<AddressState> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const address = String(formData.get('address') ?? '').replace(/\s+/g, ' ').trim();
  if (!parseAddress(organisation.name, address)) return { error: 'Écrivez-la ainsi : 12 rue des Lilas, 35000 Rennes.' };
  await prisma.organisation.update({ where: { id: organisation.id }, data: { address } });
  await recordAudit(organisation.id, user.email, 'ADRESSE_ENTREPRISE_MODIFIEE', {});
  revalidatePath('/', 'layout');
  return { error: null, ok: true };
}
