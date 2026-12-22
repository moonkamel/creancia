'use server';

import { revalidatePath } from 'next/cache';
import { STEP_ORDER, type StepKind } from '@/domain/scenario';
import { recordAudit } from '@/server/audit';
import { saveSteps, setActivation } from '@/server/repos/scenarios';
import { requireOrganisation } from '@/server/session';

export type StepsState = { errors: Partial<Record<StepKind, string[]>>; ok?: boolean; error?: string };

export async function saveStepsAction(_: StepsState, formData: FormData): Promise<StepsState> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  const steps = STEP_ORDER.map((kind) => ({
    kind,
    offsetDays: Number(String(formData.get(`${kind}.offset`) ?? '').trim()),
    enabled: formData.get(`${kind}.enabled`) === 'on',
    subjectTemplate: String(formData.get(`${kind}.subject`) ?? ''),
    bodyTemplate: String(formData.get(`${kind}.body`) ?? ''),
  }));
  const { errors } = await saveSteps(organisation.id, steps);
  if (Object.keys(errors).length) return { errors, error: 'Certaines étapes sont à corriger.' };
  await recordAudit(organisation.id, user.email, 'SCENARIO_MODIFIE', {});
  revalidatePath('/relances');
  return { errors: {}, ok: true };
}

export type ActivationState = { error: string | null };

export async function activationAction(active: boolean, _: ActivationState, formData: FormData): Promise<ActivationState> {
  const { user, organisation } = await requireOrganisation('decider', formData.get('entreprise'));
  if (active && formData.get('reviewed') !== 'on') return { error: 'Cochez la case pour confirmer que vous avez relu les modèles.' };
  const r = await setActivation(organisation.id, active);
  if (r.error) return { error: r.error };
  await recordAudit(organisation.id, user.email, active ? 'RELANCES_ACTIVEES' : 'RELANCES_DESACTIVEES', {});
  revalidatePath('/relances');
  revalidatePath('/');
  return { error: null };
}
