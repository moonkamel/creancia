import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { prisma } from '@/server/db';

export async function requireUser() {
  const session = await auth();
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
