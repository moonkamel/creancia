import { cache } from 'react';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { can, type MemberRole, type Permission } from '@/domain/roles';
import { prisma } from '@/server/db';

/** Session du visiteur, lue une seule fois par page. */
export const getSession = cache(() => auth());

export async function requireUser() {
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) redirect('/connexion');
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) redirect('/connexion');
  return user;
}

async function membershipsOf(user: { id: string; organisationId: string | null }) {
  const memberships = await prisma.membership.findMany({
    where: { userId: user.id }, orderBy: { createdAt: 'asc' }, include: { organisation: true },
  });
  return { memberships, current: memberships.find((m) => m.organisationId === user.organisationId) ?? memberships[0] ?? null };
}

/** Rôle à montrer dans la navigation, sans rien exiger ; null sans entreprise ou sans session. */
export async function currentRole(): Promise<MemberRole | null> {
  const id = (await getSession())?.user?.id;
  const user = id ? await prisma.user.findUnique({ where: { id } }) : null;
  return user ? ((await membershipsOf(user)).current?.role ?? null) : null;
}

/**
 * Personne connectée, entreprise affichée et rôle. Le droit vient de l'appartenance (Membership), jamais de
 * l'entreprise affichée seule. Toute action qui modifie quelque chose passe la permission qu'elle exige.
 * `shown` : entreprise affichée quand le formulaire a été ouvert (composant Company), pour les actions qui visent
 * l'entreprise entière ; si elle a changé dans un autre onglet, rien n'est fait.
 */
export async function requireOrganisation(permission?: Permission, shown?: FormDataEntryValue | null) {
  const user = await requireUser();
  const { memberships, current } = await membershipsOf(user);
  if (!current) redirect('/demarrage');
  if (permission && !can(current.role, permission)) redirect('/?acces=refuse');
  if (shown !== undefined && shown !== current.organisationId) redirect('/?acces=entreprise');
  return {
    user,
    organisation: current.organisation,
    role: current.role,
    companies: memberships.map((m) => ({ id: m.organisationId, name: m.organisation.name, role: m.role })),
  };
}
