import { addDays } from './dates';
import type { ISODate } from './types';

/** Dimanche de Pâques (calendrier grégorien). */
function easter(year: number): ISODate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return `${year}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}

/** Jours fériés légaux en métropole (article L3133-1 du code du travail). */
export function isHoliday(d: ISODate): boolean {
  if (['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].includes(d.slice(5))) return true;
  const e = easter(Number(d.slice(0, 4)));
  return [1, 39, 50].some((n) => addDays(e, n) === d);
}

/** Du lundi au vendredi, hors jours fériés. */
export function isBusinessDay(d: ISODate): boolean {
  const day = new Date(`${d}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6 && !isHoliday(d);
}
