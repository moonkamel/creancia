import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { INVITABLE_ROLES, ROLE_LABELS, type MemberRole } from '@/domain/roles';
import { addDays, todayParis } from '@/domain/dates';
import { frDate } from '@/domain/compose';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { SIGN_OFF, appUrl, send } from '@/server/debtor/notify';
import { getTransport, type MailTransport } from '@/server/mail/transport';

const VALIDITY_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Invitations envoyées par une entreprise en 24 h : l'adresse invitée n'a rien demandé. */
const MAX_PER_DAY = 10;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Invite une personne par e-mail. Renvoie l'erreur à afficher, ou null. */
export async function inviteMember(
  orgId: string, input: { email: string; role: MemberRole }, actor: string, opts: { now?: Date; transport?: MailTransport } = {},
): Promise<string | null> {
  const now = opts.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  if (!z.email().safeParse(email).success) return "Cette adresse e-mail n'est pas valide.";
  if (!(INVITABLE_ROLES as readonly MemberRole[]).includes(input.role)) return 'Choisissez un rôle.';
  if (await prisma.membership.count({ where: { organisationId: orgId, user: { email } } })) return 'Cette personne a déjà accès.';
  const recent = await prisma.auditEvent.count({
    where: { organisationId: orgId, action: 'acces.invitation', createdAt: { gte: new Date(Date.now() - DAY_MS) } },
  });
  if (recent >= MAX_PER_DAY) return "Trop d'invitations aujourd'hui : réessayez demain.";
  const org = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
  const token = randomBytes(32).toString('base64url');
  const [, invitation] = await prisma.$transaction([
    prisma.invitation.deleteMany({ where: { organisationId: orgId, email, acceptedAt: null } }),
    prisma.invitation.create({
      data: { organisationId: orgId, email, role: input.role, tokenHash: hash(token), expiresAt: new Date(now.getTime() + VALIDITY_DAYS * DAY_MS), createdBy: actor },
    }),
  ]);
  await recordAudit(orgId, actor, 'acces.invitation', { email, role: input.role });
  try {
    await send(opts.transport ?? getTransport(), email, 'Créancia', `${org.name} vous donne accès à ses factures`, [
      'Bonjour,',
      `${actor} vous invite à suivre les factures impayées de ${org.name} dans Créancia, en tant que ${ROLE_LABELS[input.role].toLowerCase()}.`,
      `Accepter l'invitation : ${appUrl(`/invitation/${token}`)}`,
      `Ce lien est personnel et valable jusqu'au ${frDate(addDays(todayParis(now), VALIDITY_DAYS))}. Si vous n'attendiez pas ce message, ignorez-le.`,
      SIGN_OFF,
    ]);
  } catch (e) {
    console.error('[accès] invitation non envoyée :', (e as Error).message);
    await prisma.invitation.delete({ where: { id: invitation.id } });
    return "L'e-mail d'invitation n'est pas parti : vérifiez l'adresse et réessayez.";
  }
  return null;
}

export async function findInvitation(token: string, now: Date = new Date()) {
  const i = await prisma.invitation.findUnique({ where: { tokenHash: hash(token) }, include: { organisation: { select: { name: true } } } });
  return i && !i.acceptedAt && i.expiresAt > now ? i : null;
}

/** Donne l'accès promis à la personne invitée, et à elle seule. Renvoie l'erreur à afficher, ou null. */
export async function acceptInvitation(token: string, user: { id: string; email: string }, now: Date = new Date()): Promise<string | null> {
  const gone = "Cette invitation n'est plus valable : demandez-en une nouvelle.";
  const i = await findInvitation(token, now);
  if (!i) return gone;
  if (user.email.toLowerCase() !== i.email) return `Cette invitation est destinée à une autre adresse : connectez-vous avec ${i.email}.`;
  const ok = await prisma.$transaction(async (tx) => {
    const { count } = await tx.invitation.updateMany({ where: { id: i.id, acceptedAt: null }, data: { acceptedAt: now } });
    if (count === 0) return false;
    // Un membre déjà présent garde son rôle : une invitation ne peut pas rétrograder un dirigeant.
    await tx.membership.createMany({ data: { organisationId: i.organisationId, userId: user.id, role: i.role }, skipDuplicates: true });
    await tx.user.update({ where: { id: user.id }, data: { organisationId: i.organisationId } });
    return true;
  });
  if (!ok) return gone;
  await recordAudit(i.organisationId, user.email, 'acces.accepte', { role: i.role });
  return null;
}

export async function revokeInvitation(orgId: string, invitationId: string, actor: string): Promise<void> {
  const { count } = await prisma.invitation.deleteMany({ where: { id: invitationId, organisationId: orgId, acceptedAt: null } });
  if (count) await recordAudit(orgId, actor, 'acces.invitation_retiree', { invitationId });
}

/** Retire l'accès, effectif à la page suivante. Un dirigeant ne peut pas être retiré. */
export async function removeMember(orgId: string, userId: string, actor: string): Promise<void> {
  const { count } = await prisma.membership.deleteMany({ where: { organisationId: orgId, userId, role: { not: 'DIRIGEANT' } } });
  if (!count) return;
  await prisma.user.updateMany({ where: { id: userId, organisationId: orgId }, data: { organisationId: null } });
  await recordAudit(orgId, actor, 'acces.retire', { userId });
}

/** Change l'entreprise affichée, seulement parmi celles que la personne peut suivre. */
export async function switchCompany(userId: string, orgId: string): Promise<boolean> {
  if (!(await prisma.membership.count({ where: { userId, organisationId: orgId } }))) return false;
  await prisma.user.update({ where: { id: userId }, data: { organisationId: orgId } });
  return true;
}

/** Une personne invitée peut aussi créer sa propre entreprise ; un dirigeant a déjà la sienne. */
export const canCreateCompany = async (userId: string): Promise<boolean> =>
  (await prisma.membership.count({ where: { userId, role: 'DIRIGEANT' } })) === 0;
