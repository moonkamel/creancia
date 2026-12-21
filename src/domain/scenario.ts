import { addDays, daysBetween } from './dates';
import type { ISODate } from './types';

export type StepKind = 'RAPPEL' | 'CONSTAT' | 'RELANCE' | 'RELANCE_FERME' | 'MISE_EN_DEMEURE';

export const STEP_ORDER: StepKind[] = ['RAPPEL', 'CONSTAT', 'RELANCE', 'RELANCE_FERME', 'MISE_EN_DEMEURE'];

export const STEP_LABELS: Record<StepKind, string> = {
  RAPPEL: 'Rappel avant échéance',
  CONSTAT: 'Constat de retard',
  RELANCE: 'Relance',
  RELANCE_FERME: 'Relance ferme avec pénalités',
  MISE_EN_DEMEURE: 'Mise en demeure',
};

export interface StepTemplate {
  kind: StepKind;
  offsetDays: number;
  subjectTemplate: string;
  bodyTemplate: string;
}

export const DEFAULT_STEPS: StepTemplate[] = [
  {
    kind: 'RAPPEL',
    offsetDays: -5,
    subjectTemplate: 'Petit rappel : facture {facture}',
    bodyTemplate:
      'Bonjour,\n\nNous nous permettons de vous rappeler que la facture {facture} arrive bientôt à échéance. Vous trouverez ci-dessous les informations utiles pour son règlement.\n\nNous vous remercions par avance.',
  },
  {
    kind: 'CONSTAT',
    offsetDays: 1,
    subjectTemplate: 'Facture {facture} : échéance dépassée',
    bodyTemplate:
      "Bonjour,\n\nSauf erreur de notre part, la facture {facture} n'a pas encore été réglée alors que son échéance est passée. Il s'agit peut-être d'un simple oubli : pourriez-vous vérifier de votre côté ?\n\nSi un problème empêche le règlement, n'hésitez pas à nous répondre directement.",
  },
  {
    kind: 'RELANCE',
    offsetDays: 8,
    subjectTemplate: 'Relance : facture {facture}',
    bodyTemplate:
      'Bonjour,\n\nNous revenons vers vous au sujet de la facture {facture}, qui reste impayée malgré notre précédent message. Nous vous remercions de bien vouloir procéder à son règlement dans les meilleurs délais, ou de nous indiquer ce qui le retarde.',
  },
  {
    kind: 'RELANCE_FERME',
    offsetDays: 15,
    subjectTemplate: 'Facture {facture} : règlement attendu',
    bodyTemplate:
      "Bonjour,\n\nMalgré nos relances, la facture {facture} n'est toujours pas réglée. Comme le prévoit la loi pour les retards de paiement entre professionnels, le montant dû comprend désormais les pénalités de retard, détaillées ci-dessous.\n\nNous vous demandons de régulariser cette situation rapidement.",
  },
  {
    kind: 'MISE_EN_DEMEURE',
    offsetDays: 30,
    subjectTemplate: 'Mise en demeure : facture {facture}',
    bodyTemplate:
      "Bonjour,\n\nNos précédentes relances concernant la facture {facture} étant restées sans effet, nous vous mettons en demeure de régler les sommes détaillées ci-dessous dans un délai de huit jours à compter de la réception de ce message.\n\nÀ défaut, nous serons contraints d'engager une procédure de recouvrement.",
  },
];

/** Écart minimal, en jours, entre deux messages envoyés pour une même facture. */
export const MIN_GAP_DAYS = 5;

export interface SelectInput {
  steps: Array<{ id: string; kind: StepKind; offsetDays: number; enabled: boolean }>;
  dueDate: ISODate;
  today: ISODate;
  consumed: Array<{ stepId: string; plannedFor: ISODate }>;
}

const maxDate = (...ds: ISODate[]): ISODate => ds.reduce((a, b) => (a > b ? a : b));

/**
 * Étape à planifier aujourd'hui (pour un envoi au plus tôt demain), ou null.
 * Ne revient jamais en arrière, ne rattrape pas les étapes manquées une à une,
 * et ne commence jamais par une mise en demeure s'il existe une étape plus douce.
 */
export function selectStep(i: SelectInput): { stepId: string; kind: StepKind; plannedFor: ISODate } | null {
  const consumedIds = new Set(i.consumed.map((c) => c.stepId));
  const consumedSteps = i.steps.filter((s) => consumedIds.has(s.id));
  const maxOffset = consumedSteps.length ? Math.max(...consumedSteps.map((s) => s.offsetDays)) : -Infinity;
  const last = i.consumed.length ? maxDate(...i.consumed.map((c) => c.plannedFor)) : null;
  const tomorrow = addDays(i.today, 1);
  const earliest = (s: { offsetDays: number }) => {
    const send = addDays(i.dueDate, s.offsetDays);
    return last ? maxDate(send, addDays(last, MIN_GAP_DAYS)) : send;
  };
  const candidates = i.steps
    .filter((s) => s.enabled && !consumedIds.has(s.id) && s.offsetDays > maxOffset)
    .filter((s) => daysBetween(earliest(s), tomorrow) >= 0)
    .sort((a, b) => a.offsetDays - b.offsetDays);
  if (!candidates.length) return null;
  let chosen = candidates[candidates.length - 1];
  if (i.consumed.length === 0 && chosen.kind === 'MISE_EN_DEMEURE') {
    const softer = candidates.filter((s) => s.kind !== 'MISE_EN_DEMEURE');
    if (softer.length) chosen = softer[softer.length - 1];
  }
  return { stepId: chosen.id, kind: chosen.kind, plannedFor: maxDate(earliest(chosen), tomorrow) };
}
