'use server';

import { revalidatePath } from 'next/cache';
import type { CommercantStatus } from '@/domain/types';
import { prisma } from '@/server/db';
import { recordAudit } from '@/server/audit';
import { requireOrganisation } from '@/server/session';

export async function confirmOrganisationCommercantAction(status: CommercantStatus): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider');
  if (status !== 'OUI' && status !== 'NON') throw new Error('Statut invalide');
  await prisma.organisation.update({ where: { id: organisation.id }, data: { commercant: status } });
  await recordAudit(organisation.id, user.email, 'STATUT_ENTREPRISE_CONFIRME', { status });
  revalidatePath('/', 'layout');
}
