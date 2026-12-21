import { redirect } from 'next/navigation';
import { requireUser } from '@/server/session';
import { Onboarding } from './Onboarding';

export const metadata = { title: 'Démarrage — Créancia' };

export default async function DemarragePage() {
  const user = await requireUser();
  if (user.organisationId) redirect('/');
  return <Onboarding />;
}
