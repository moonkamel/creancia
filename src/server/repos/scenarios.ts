import { checkTemplate } from '@/domain/guards';
import { DEFAULT_STEPS, STEP_ORDER, type StepKind } from '@/domain/scenario';
import { prisma } from '@/server/db';

export async function ensureScenario(orgId: string) {
  const scenario = await prisma.scenario.upsert({
    where: { organisationId: orgId },
    create: { organisationId: orgId },
    update: {},
  });
  await prisma.scenarioStep.createMany({
    data: DEFAULT_STEPS.map((s) => ({ scenarioId: scenario.id, ...s })),
    skipDuplicates: true,
  });
  const steps = await prisma.scenarioStep.findMany({ where: { scenarioId: scenario.id } });
  steps.sort((a, b) => STEP_ORDER.indexOf(a.kind) - STEP_ORDER.indexOf(b.kind));
  return { ...scenario, steps };
}

export type ScenarioWithSteps = Awaited<ReturnType<typeof ensureScenario>>;

export interface StepInput {
  kind: StepKind;
  offsetDays: number;
  enabled: boolean;
  subjectTemplate: string;
  bodyTemplate: string;
}

/** Enregistre les étapes ; rien n'est modifié si une seule est invalide. */
export async function saveSteps(orgId: string, steps: StepInput[]): Promise<{ errors: Partial<Record<StepKind, string[]>> }> {
  const errors: Partial<Record<StepKind, string[]>> = {};
  const add = (k: StepKind, m: string) => (errors[k] ??= []).push(m);
  const ordered = STEP_ORDER.map((k) => steps.find((s) => s.kind === k));
  let previous: number | null = null;
  ordered.forEach((s, i) => {
    const kind = STEP_ORDER[i];
    if (!s) return add(kind, 'Étape manquante.');
    if (!Number.isInteger(s.offsetDays) || s.offsetDays < -60 || s.offsetDays > 365) {
      add(kind, 'Le délai doit être un nombre entier de jours, entre -60 et 365.');
    } else if (previous !== null && s.offsetDays <= previous) {
      add(kind, "Chaque étape doit venir après la précédente : augmentez le délai.");
    }
    previous = Number.isInteger(s.offsetDays) ? s.offsetDays : previous;
    if (!s.subjectTemplate.trim()) add(kind, "L'objet est vide.");
    if (!s.bodyTemplate.trim()) add(kind, 'Le texte est vide.');
    for (const v of [...checkTemplate(s.subjectTemplate), ...checkTemplate(s.bodyTemplate)]) add(kind, v);
  });
  if (Object.keys(errors).length) return { errors };

  const scenario = await ensureScenario(orgId);
  await prisma.$transaction(
    ordered.map((s) =>
      prisma.scenarioStep.update({
        where: { scenarioId_kind: { scenarioId: scenario.id, kind: s!.kind } },
        data: {
          offsetDays: s!.offsetDays,
          enabled: s!.enabled,
          subjectTemplate: s!.subjectTemplate.trim(),
          bodyTemplate: s!.bodyTemplate.trim(),
        },
      }),
    ),
  );
  return { errors: {} };
}

export async function setActivation(orgId: string, active: boolean): Promise<{ error?: string }> {
  const scenario = await ensureScenario(orgId);
  if (active) {
    const org = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
    if (!org.iban) return { error: "Ajoutez votre IBAN dans les réglages avant d'activer les relances." };
  }
  await prisma.scenario.update({ where: { id: scenario.id }, data: { activatedAt: active ? new Date() : null } });
  return {};
}
