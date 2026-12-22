import { addDays as fnsAddDays, addMonths as fnsAddMonths, addYears as fnsAddYears, differenceInCalendarDays } from 'date-fns';
import type { ISODate } from './types';

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Toutes les dates métier sont manipulées à minuit UTC pour éviter les effets d'heure d'été. */
function toDate(d: ISODate): Date {
  const m = ISO_RE.exec(d);
  if (!m) throw new Error(`Date invalide : ${d}`);
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (date.toISOString().slice(0, 10) !== d) throw new Error(`Date invalide : ${d}`);
  return date;
}

function toISO(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function isValidISODate(d: string): boolean {
  try {
    toDate(d);
    return true;
  } catch {
    return false;
  }
}

/** Nombre de jours de `a` à `b` (b − a). */
export function daysBetween(a: ISODate, b: ISODate): number {
  return differenceInCalendarDays(toDate(b), toDate(a));
}

export function addDays(d: ISODate, n: number): ISODate {
  return toISO(fnsAddDays(toDate(d), n));
}

export function addMonths(d: ISODate, n: number): ISODate {
  return toISO(fnsAddMonths(toDate(d), n));
}

export function addYears(d: ISODate, n: number): ISODate {
  return toISO(fnsAddYears(toDate(d), n));
}

/** Date du jour à Paris. `CREANCIA_TODAY` la fixe pour les tests de bout en bout. */
export function todayParis(now: Date = new Date()): ISODate {
  const forced = process.env.CREANCIA_TODAY;
  if (forced && process.env.NODE_ENV !== 'production') return forced;
  if (forced && process.env.CREANCIA_ALLOW_FIXED_TODAY === '1') return forced;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
