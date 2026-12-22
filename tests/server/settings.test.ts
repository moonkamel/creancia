import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { SettingsError, updateSettings } from '@/server/repos/settings';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { createOrg, resetDb } from '../helpers/db';

const base = { iban: null, bic: null, signature: 'Marie', replyToEmail: null, approvalThresholdCents: 500000, tone: 'CORDIAL' as const, planMaxInstallments: 3 };

describe('updateSettings', () => {
  beforeEach(resetDb);

  it('enregistre un IBAN valide, normalisé', async () => {
    const org = await createOrg();
    await updateSettings(org.id, { ...base, iban: 'fr76 3000 6000 0112 3456 7890 189', replyToEmail: 'marie@atelier.fr' });
    const o = await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } });
    expect(o.iban).toBe('FR7630006000011234567890189');
    expect(o.replyToEmail).toBe('marie@atelier.fr');
    expect(o.signature).toBe('Marie');
  });

  it("refuse d'effacer l'IBAN tant que les relances sont actives", async () => {
    const org = await createOrg();
    await updateSettings(org.id, { ...base, iban: 'FR7630006000011234567890189' });
    await ensureScenario(org.id);
    await setActivation(org.id, true);
    await expect(updateSettings(org.id, { ...base, iban: '' })).rejects.toMatchObject({ field: 'iban' });
  });

  it('enregistre la limite d’échéancier', async () => {
    const org = await createOrg();
    await updateSettings(org.id, { ...base, planMaxInstallments: 4 });
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } })).planMaxInstallments).toBe(4);
  });

  it('refuse une limite d’échéancier hors de 0 à 6', async () => {
    const org = await createOrg();
    await expect(updateSettings(org.id, { ...base, planMaxInstallments: 7 })).rejects.toMatchObject({ field: 'planMaxInstallments' });
    await expect(updateSettings(org.id, { ...base, planMaxInstallments: -1 })).rejects.toMatchObject({ field: 'planMaxInstallments' });
  });

  it('refuse un IBAN invalide', async () => {
    const org = await createOrg();
    await expect(updateSettings(org.id, { ...base, iban: 'FR76 0000' })).rejects.toMatchObject({ field: 'iban' });
  });

  it('refuse un seuil négatif', async () => {
    const org = await createOrg();
    const err = await updateSettings(org.id, { ...base, approvalThresholdCents: -1 }).catch((e) => e);
    expect(err).toBeInstanceOf(SettingsError);
    expect(err.field).toBe('approvalThresholdCents');
  });
});
