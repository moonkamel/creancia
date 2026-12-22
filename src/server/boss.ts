import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/server/db';

/**
 * Le dirigeant : premier membre de l'entreprise à avoir ce rôle (l'e-mail départage). À inclure dans une organisation.
 * Un collaborateur ou un comptable invité ne reçoit jamais les alertes ni les demandes de validation.
 */
export const BOSS_MEMBERS = {
  where: { role: 'DIRIGEANT' },
  orderBy: [{ createdAt: 'asc' }, { user: { email: 'asc' } }],
  include: { user: { select: { id: true, email: true } } },
} satisfies Prisma.Organisation$membersArgs;

export async function findBoss(orgId: string): Promise<{ id: string; email: string } | null> {
  const m = await prisma.membership.findFirst({ ...BOSS_MEMBERS, where: { organisationId: orgId, role: 'DIRIGEANT' } });
  return m?.user ?? null;
}
