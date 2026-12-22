import { redirect } from 'next/navigation';
import { canCreateCompany } from '@/server/members';
import { requireUser } from '@/server/session';
import { Onboarding } from './Onboarding';

export const metadata = { title: 'Démarrage — Créancia' };

export default async function DemarragePage() {
  const user = await requireUser();
  if (!(await canCreateCompany(user.id))) redirect('/');
  return <Onboarding />;
}
