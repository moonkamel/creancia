import { addDays, addMonths, isValidISODate } from './dates';
import type { Cents, ISODate } from './types';

/** Jours de tolérance après une échéance avant de considérer l'échéancier comme rompu. */
export const PLAN_GRACE_DAYS = 5;
export const PLAN_MIN_INSTALLMENTS = 2;
export const PLAN_MAX_INSTALLMENTS = 6;
/** La première mensualité tombe au plus tard ce nombre de jours après la proposition. */
export const PLAN_MAX_FIRST_DELAY_DAYS = 30;

export interface ScheduledInstallment {
  rank: number;
  dueDate: ISODate;
  amount: Cents;
}

/** Mensualités égales (arrondies au centime inférieur), la dernière absorbe le reste. */
export function buildSchedule(total: Cents, count: number, firstDate: ISODate): ScheduledInstallment[] {
  const base = Math.floor(total / count);
  return Array.from({ length: count }, (_, i) => ({
    rank: i + 1,
    // Toujours depuis la première date : 31/01 → 28/02 → 31/03, sans dérive.
    dueDate: addMonths(firstDate, i),
    amount: i === count - 1 ? total - base * (count - 1) : base,
  }));
}

export type ProposalResult = { ok: true; decision: 'AUTO' | 'A_VALIDER' } | { ok: false; error: string };

export function evaluateProposal(p: { count: number; firstDate: ISODate; today: ISODate; maxAuto: number }): ProposalResult {
  if (!Number.isInteger(p.count) || p.count < PLAN_MIN_INSTALLMENTS || p.count > PLAN_MAX_INSTALLMENTS) {
    return { ok: false, error: 'Choisissez entre 2 et 6 mensualités.' };
  }
  if (!isValidISODate(p.firstDate) || p.firstDate <= p.today || p.firstDate > addDays(p.today, PLAN_MAX_FIRST_DELAY_DAYS)) {
    return { ok: false, error: 'La première échéance doit tomber dans les 30 prochains jours.' };
  }
  return { ok: true, decision: p.count <= p.maxAuto ? 'AUTO' : 'A_VALIDER' };
}

export type PlanProgress = 'EN_COURS' | 'ROMPU' | 'TERMINE';

/** Où en est un échéancier accepté, d'après ce qui a été payé depuis son acceptation. */
export function planProgress(p: { installments: { dueDate: ISODate; amount: Cents }[]; paidSinceStart: Cents; today: ISODate }): PlanProgress {
  const total = p.installments.reduce((s, i) => s + i.amount, 0);
  if (p.paidSinceStart >= total) return 'TERMINE';
  const overdue = p.installments
    .filter((i) => addDays(i.dueDate, PLAN_GRACE_DAYS) < p.today)
    .reduce((s, i) => s + i.amount, 0);
  return overdue > p.paidSinceStart ? 'ROMPU' : 'EN_COURS';
}

export type InstallmentTone = 'ok' | 'late' | 'neutral';

/** Libellé d'une mensualité sur la fiche du dirigeant. */
export function installmentStatus(
  planStatus: string, i: { rank: number; dueDate: ISODate; remaining: Cents }, today: ISODate,
): { label: string; tone: InstallmentTone } {
  if (planStatus !== 'ACCEPTE') return { label: `Mensualité ${i.rank}`, tone: 'neutral' };
  if (i.remaining === 0) return { label: 'Payée', tone: 'ok' };
  return i.dueDate < today ? { label: 'En retard', tone: 'late' } : { label: 'À venir', tone: 'neutral' };
}
