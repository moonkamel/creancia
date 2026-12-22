import { redirect } from 'next/navigation';
import { prisma } from '@/server/db';
import { requireUser } from '@/server/session';
import { Onboarding } from './Onboarding';

export const metadata = { title: 'Démarrage — Créancia' };

export default async function DemarragePage() {
  const user = await requireUser();
  if (await prisma.membership.count({ where: { userId: user.id } })) redirect('/');
  return <Onboarding />;
}
