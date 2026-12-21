import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { chooseBailiff, listActiveBailiffs, upsertBailiffs } from '@/server/repos/bailiffs';
import { createOrg, resetDb } from '../helpers/db';

const A = { name: 'Maître Alpha', office: 'Étude Alpha, Lyon', email: 'Alpha@exemple.test' };
const B = { name: 'Maître Bêta', office: 'Étude Bêta, Nantes', email: 'beta@exemple.test' };

describe('commissaires de justice partenaires', () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.bailiff.deleteMany();
  });

  it('crée puis désactive ceux qui ne sont plus dans la liste', async () => {
    expect(await upsertBailiffs([A, B])).toEqual({ created: 2, updated: 0 });
    expect(await upsertBailiffs([A])).toEqual({ created: 0, updated: 1 });
    const all = await prisma.bailiff.findMany({ orderBy: { name: 'asc' } });
    expect(all.map((b) => [b.email, b.active])).toEqual([
      ['alpha@exemple.test', true],
      ['beta@exemple.test', false],
    ]);
    expect((await listActiveBailiffs()).map((b) => b.name)).toEqual(['Maître Alpha']);
  });

  it("refuse un commissaire inactif ou inconnu", async () => {
    await upsertBailiffs([A, B]);
    await upsertBailiffs([A]);
    const org = await createOrg();
    const beta = await prisma.bailiff.findUniqueOrThrow({ where: { email: 'beta@exemple.test' } });
    await expect(chooseBailiff(org.id, beta.id)).rejects.toThrow('Commissaire de justice inconnu.');
    await expect(chooseBailiff(org.id, 'nope')).rejects.toThrow('Commissaire de justice inconnu.');
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } })).bailiffId).toBeNull();
    const alpha = await prisma.bailiff.findUniqueOrThrow({ where: { email: 'alpha@exemple.test' } });
    await chooseBailiff(org.id, alpha.id);
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } })).bailiffId).toBe(alpha.id);
    await chooseBailiff(org.id, null);
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } })).bailiffId).toBeNull();
  });

  it('resetDb vide les procédures', async () => {
    await resetDb();
    expect(await prisma.procedure.count()).toBe(0);
    expect(await prisma.procedureEvent.count()).toBe(0);
  });
});
