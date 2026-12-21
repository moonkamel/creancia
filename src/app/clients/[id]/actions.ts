'use server';

import { revalidatePath } from 'next/cache';
import type { CommercantStatus } from '@/domain/types';
import { prisma } from '@/server/db';
import { recordAudit } from '@/server/audit';
import { requireOrganisation } from '@/server/session';

export async function confirmClientCommercantAction(clientId: string, status: CommercantStatus): Promise<void> {
  const { user, organisation } = await requireOrganisation();
  if (!['OUI', 'NON'].includes(status)) throw new Error('Statut invalide');
  const res = await prisma.client.updateMany({ where: { id: clientId, organisationId: organisation.id }, data: { commercant: status } });
  if (res.count === 0) throw new Error('Client introuvable');
  await recordAudit(organisation.id, user.email, 'STATUT_CLIENT_CONFIRME', { clientId, status });
  revalidatePath('/', 'layout');
}
