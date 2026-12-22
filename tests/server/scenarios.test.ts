import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { DEFAULT_STEPS } from '@/domain/scenario';
import { ensureScenario, saveSteps, setActivation } from '@/server/repos/scenarios';
import { createOrg, resetDb } from '../helpers/db';

describe('scénarios', () => {
  beforeEach(resetDb);

  it('ensureScenario crée les 5 étapes une seule fois', async () => {
    const org = await createOrg();
    await ensureScenario(org.id);
    const s = await ensureScenario(org.id);
    expect(s.steps.map((x) => x.kind)).toEqual(['RAPPEL', 'CONSTAT', 'RELANCE', 'RELANCE_FERME', 'MISE_EN_DEMEURE']);
    expect(await prisma.scenarioStep.count()).toBe(5);
    expect(s.activatedAt).toBeNull();
  });

  it('saveSteps refuse une formulation interdite et ne modifie rien', async () => {
    const org = await createOrg();
    await ensureScenario(org.id);
    const steps = DEFAULT_STEPS.map((s) => ({ ...s, enabled: true }));
    steps[2] = { ...steps[2], bodyTemplate: 'Un huissier passera.' };
    const r = await saveSteps(org.id, steps);
    expect(r.errors.RELANCE?.join(' ')).toContain('huissier');
    const relance = await prisma.scenarioStep.findFirstOrThrow({ where: { kind: 'RELANCE' } });
    expect(relance.bodyTemplate).toBe(DEFAULT_STEPS[2].bodyTemplate);
  });

  it('saveSteps refuse des délais dans le désordre', async () => {
    const org = await createOrg();
    await ensureScenario(org.id);
    const steps = DEFAULT_STEPS.map((s) => ({ ...s, enabled: true }));
    steps[3] = { ...steps[3], offsetDays: 5 };
    const r = await saveSteps(org.id, steps);
    expect(r.errors.RELANCE_FERME?.length).toBeGreaterThan(0);
  });

  it('saveSteps enregistre des modifications valides', async () => {
    const org = await createOrg();
    await ensureScenario(org.id);
    const steps = DEFAULT_STEPS.map((s) => ({ ...s, enabled: s.kind !== 'RAPPEL' }));
    steps[1] = { ...steps[1], offsetDays: 3 };
    expect((await saveSteps(org.id, steps)).errors).toEqual({});
    const s = await ensureScenario(org.id);
    expect(s.steps[0].enabled).toBe(false);
    expect(s.steps[1].offsetDays).toBe(3);
  });

  it('activation impossible sans IBAN', async () => {
    const org = await createOrg();
    expect(await setActivation(org.id, true)).toEqual({ error: "Ajoutez votre IBAN dans les réglages avant d'activer les relances." });
    await prisma.organisation.update({ where: { id: org.id }, data: { iban: 'FR7630006000011234567890189' } });
    expect(await setActivation(org.id, true)).toEqual({});
    expect((await ensureScenario(org.id)).activatedAt).not.toBeNull();
    await setActivation(org.id, false);
    expect((await ensureScenario(org.id)).activatedAt).toBeNull();
  });
});
