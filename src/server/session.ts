import { cache } from 'react';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { prisma } from '@/server/db';

/** Session du visiteur, lue une seule fois par page. */
export const getSession = cache(() => auth());

export async function requireUser() {
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) redirect('/connexion');
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { organisation: true } });
  if (!user) redirect('/connexion');
  return user;
}

export async function requireOrganisation() {
  const user = await requireUser();
  if (!user.organisation) redirect('/demarrage');
  const { organisation, ...rest } = user;
  return { user: rest, organisation };
}
