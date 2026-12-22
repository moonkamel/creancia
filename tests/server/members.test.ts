import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/server/db';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { acceptInvitation, findInvitation, inviteMember, revokeInvitation, removeMember, switchCompany, canCreateCompany } from '@/server/members';
import { findBoss } from '@/server/boss';
import { createOrg, resetDb } from '../helpers/db';

const session = { userId: '' };
vi.mock('@/auth', () => ({ auth: async () => (session.userId ? { user: { id: session.userId } } : null) }));
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
const { requireOrganisation } = await import('@/server/session');

const now = new Date('2026-11-15T10:00:00Z');
let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: 'x' }; } };
let orgId: string;
let boss: { id: string; email: string };

const user = (email: string, organisationId?: string) => prisma.user.create({ data: { email, organisationId } });
const tokenOf = () => /\/invitation\/([\w-]+)/.exec(sent.at(-1)!.text)![1];
const invite = async (email = 'compta@cabinet.fr', role: 'COLLABORATEUR' | 'COMPTABLE' = 'COMPTABLE') => {
  expect(await inviteMember(orgId, { email, role }, boss.email, { now, transport })).toBeNull();
  return tokenOf();
};

beforeEach(async () => {
  await resetDb();
  sent = [];
  orgId = (await createOrg()).id;
  boss = await prisma.user.create({ data: { email: 'marie@atelier.fr', organisationId: orgId, memberships: { create: { organisationId: orgId } } } });
});

describe('invitation', () => {
  it('envoyée par e-mail, acceptée une seule fois par la bonne personne', async () => {
    const token = await invite('Compta@Cabinet.fr');
    expect(sent[0]).toMatchObject({ to: 'compta@cabinet.fr' });
    expect(JSON.stringify(await prisma.invitation.findMany())).not.toContain(token);
    const other = await user('autre@exemple.fr');
    expect(await acceptInvitation(token, other, now)).toMatch(/adresse/);
    const guest = await user('compta@cabinet.fr');
    expect(await acceptInvitation(token, guest, now)).toBeNull();
    expect(await prisma.membership.findFirst({ where: { userId: guest.id } })).toMatchObject({ organisationId: orgId, role: 'COMPTABLE' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: guest.id } })).organisationId).toBe(orgId);
    expect(await acceptInvitation(token, guest, now)).toMatch(/plus valable/);
  });
  it('périmée après 7 jours, ou retirée', async () => {
    const token = await invite();
    expect(await findInvitation(token, new Date('2026-11-23T10:00:00Z'))).toBeNull();
    expect(await findInvitation(token, now)).toMatchObject({ role: 'COMPTABLE' });
    await revokeInvitation(orgId, (await prisma.invitation.findFirstOrThrow()).id, boss.email);
    expect(await findInvitation(token, now)).toBeNull();
  });
  it('refusée pour un membre, une adresse fausse, le rôle de dirigeant ou au-delà de la limite', async () => {
    const opts = { now, transport };
    expect(await inviteMember(orgId, { email: boss.email, role: 'COMPTABLE' }, boss.email, opts)).toMatch(/déjà accès/);
    expect(await inviteMember(orgId, { email: 'rien', role: 'COMPTABLE' }, boss.email, opts)).toMatch(/valide/);
    expect(await inviteMember(orgId, { email: 'a@b.fr', role: 'DIRIGEANT' as never }, boss.email, opts)).toMatch(/rôle/);
    for (let i = 0; i < 10; i++) await invite(`x${i}@b.fr`);
    expect(await inviteMember(orgId, { email: 'x11@b.fr', role: 'COMPTABLE' }, boss.email, opts)).toMatch(/Trop/);
  });
  it('une nouvelle invitation à la même adresse remplace l’ancienne', async () => {
    const first = await invite();
    const second = await invite();
    expect(await findInvitation(first, now)).toBeNull();
    expect(await findInvitation(second, now)).not.toBeNull();
  });
});

describe('accès', () => {
  it('le dirigeant reste le destinataire des alertes, même si l’invité a un compte plus ancien', async () => {
    const guest = await prisma.user.create({ data: { email: 'ancien@cabinet.fr', createdAt: new Date('2020-01-01') } });
    await acceptInvitation(await invite('ancien@cabinet.fr'), guest, now);
    expect((await findBoss(orgId))?.email).toBe(boss.email);
  });
  it('contrôlé côté serveur selon le rôle', async () => {
    const guest = await user('compta@cabinet.fr');
    await acceptInvitation(await invite(), guest, now);
    session.userId = guest.id;
    expect((await requireOrganisation()).role).toBe('COMPTABLE');
    await expect(requireOrganisation('suivre')).rejects.toThrow('REDIRECT /?acces=refuse');
    session.userId = boss.id;
    expect((await requireOrganisation('decider')).role).toBe('DIRIGEANT');
  });
  it('page restée ouverte sur une autre entreprise : rien n’est modifié', async () => {
    session.userId = boss.id;
    expect((await requireOrganisation('decider', orgId)).organisation.id).toBe(orgId);
    await expect(requireOrganisation('decider', 'autre')).rejects.toThrow('REDIRECT /?acces=entreprise');
    await expect(requireOrganisation('decider', null)).rejects.toThrow('REDIRECT /?acces=entreprise');
  });
  it('une personne invitée peut créer sa propre entreprise, un dirigeant n’en crée pas une seconde', async () => {
    const guest = await user('compta@cabinet.fr', orgId);
    await prisma.membership.create({ data: { organisationId: orgId, userId: guest.id, role: 'COMPTABLE' } });
    expect(await canCreateCompany(guest.id)).toBe(true);
    expect(await canCreateCompany(boss.id)).toBe(false);
  });
  it('une entreprise affichée sans droit n’ouvre rien', async () => {
    session.userId = (await user('intrus@exemple.fr', orgId)).id;
    await expect(requireOrganisation()).rejects.toThrow('REDIRECT /demarrage');
  });
  it('retrait immédiat ; retour à une autre entreprise ; le dirigeant ne peut pas être retiré', async () => {
    const other = await createOrg({ siren: '552100554', name: 'Autre' });
    const guest = await prisma.user.create({ data: { email: 'compta@cabinet.fr', organisationId: other.id, memberships: { create: { organisationId: other.id, role: 'COMPTABLE' } } } });
    await acceptInvitation(await invite(), guest, now);
    session.userId = guest.id;
    expect((await requireOrganisation()).organisation.id).toBe(orgId);
    expect(await switchCompany(guest.id, other.id)).toBe(true);
    expect((await requireOrganisation()).organisation.id).toBe(other.id);
    expect(await switchCompany(guest.id, orgId)).toBe(true);
    await removeMember(orgId, guest.id, boss.email);
    expect((await requireOrganisation()).organisation.id).toBe(other.id);
    expect(await switchCompany(guest.id, orgId)).toBe(false);
    await removeMember(orgId, boss.id, boss.email);
    expect(await findBoss(orgId)).toMatchObject({ email: boss.email });
  });
});
