import { addDays } from './dates';
import { semesterStart } from './penalties';
import type { ISODate, RatePeriod } from './types';

/**
 * Taux de référence des pénalités de retard, par semestre. À compléter fin juin et fin décembre, jamais de mémoire.
 *
 * - bceRefiPct : opérations principales de refinancement, taux en vigueur au premier jour du semestre.
 *   Source : https://www.ecb.europa.eu/stats/policy_and_exchange_rates/key_ecb_interest_rates/
 * - legalRateProPct : taux de l'intérêt légal, « autres cas » (professionnels), fixé par arrêté.
 *   `null` tant que l'arrêté n'a pas paru au Journal officiel.
 *
 * Relevés le 22 décembre 2026 : BCE sur son site ; taux légal par recherche (arrêté du 26 juin 2026 pour le second
 * semestre 2026, tableaux publiés pour les précédents), à recouper avec Légifrance avant les pilotes.
 */
export const OFFICIAL_RATES: RatePeriod[] = [
  { start: '2021-07-01', bceRefiPct: 0, legalRateProPct: 0.76 },
  { start: '2022-01-01', bceRefiPct: 0, legalRateProPct: 0.76 },
  { start: '2022-07-01', bceRefiPct: 0, legalRateProPct: 0.77 },
  { start: '2023-01-01', bceRefiPct: 2.5, legalRateProPct: 2.06 },
  { start: '2023-07-01', bceRefiPct: 4, legalRateProPct: 4.22 },
  { start: '2024-01-01', bceRefiPct: 4.5, legalRateProPct: 5.07 },
  { start: '2024-07-01', bceRefiPct: 4.25, legalRateProPct: 4.92 },
  { start: '2025-01-01', bceRefiPct: 3.15, legalRateProPct: 3.71 },
  { start: '2025-07-01', bceRefiPct: 2.15, legalRateProPct: 2.76 },
  { start: '2026-01-01', bceRefiPct: 2.15, legalRateProPct: 2.62 },
  { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 2.75 },
  { start: '2027-01-01', bceRefiPct: 2.9, legalRateProPct: null },
];

const NOTICE_DAYS = 15;

/** Premier semestre dont un taux manque, parmi celui en cours et celui qui commence dans les 15 jours. */
export function missingSemester(rates: RatePeriod[], today: ISODate): ISODate | null {
  const needed = [semesterStart(today), semesterStart(addDays(today, NOTICE_DAYS))];
  return needed.find((s) => (rates.find((r) => r.start === s)?.legalRateProPct ?? null) === null) ?? null;
}
