import { addDays, daysBetween } from './dates';
import type { Cents, CommercantStatus, ISODate, PaymentEvent, RatePeriod } from './types';

export const FLAT_INDEMNITY: Cents = 4_000;

export class MissingRateError extends Error {
  constructor(public semesterStart: ISODate) {
    super(`Taux de référence manquant pour le semestre commençant le ${semesterStart}`);
    this.name = 'MissingRateError';
  }
}

export interface LateChargesInput {
  amountTtc: Cents;
  dueDate: ISODate;
  asOf: ISODate;
  payments: PaymentEvent[];
  debtorCommercant: CommercantStatus;
  contractRatePct: number | null;
  rates: RatePeriod[];
}

export interface LateCharges {
  daysLate: number;
  outstanding: Cents;
  penalties: Cents;
  indemnity: Cents;
  totalDue: Cents;
}

export function semesterStart(d: ISODate): ISODate {
  const month = Number(d.slice(5, 7));
  return `${d.slice(0, 4)}-${month <= 6 ? '01' : '07'}-01`;
}

/**
 * Pénalités de retard (art. L441-10 C. com.) et indemnité forfaitaire (D441-5).
 * Intérêts simples, base 365, pour chaque jour D de dueDate+1 à asOf inclus,
 * sur le solde après les paiements datés avant D. Arrondi unique au centime.
 */
export function computeLateCharges(i: LateChargesInput): LateCharges {
  const paid = i.payments.filter((p) => p.date <= i.asOf).reduce((s, p) => s + p.amount, 0);
  const outstanding = Math.max(0, i.amountTtc - paid);
  const daysLate = Math.max(0, daysBetween(i.dueDate, i.asOf));
  const legalRegime = i.debtorCommercant !== 'NON';

  const rateFor = (day: ISODate): number => {
    if (!legalRegime) return i.contractRatePct ?? 0;
    const start = semesterStart(day);
    const period = i.rates.find((r) => r.start === start);
    if (!period) throw new MissingRateError(start);
    if (i.contractRatePct === null) return period.bceRefiPct + 10;
    if (period.legalRateProPct === null) throw new MissingRateError(start);
    return Math.max(i.contractRatePct, 3 * period.legalRateProPct);
  };

  let interest = 0;
  for (let n = 1; n <= daysLate; n++) {
    const day = addDays(i.dueDate, n);
    const balance = i.amountTtc - i.payments.filter((p) => p.date < day).reduce((s, p) => s + p.amount, 0);
    if (balance <= 0) break;
    const rate = rateFor(day);
    interest += (balance * rate) / 100 / 365;
  }

  const penalties = Math.round(interest);
  const indemnity = legalRegime && daysLate > 0 ? FLAT_INDEMNITY : 0;
  const totalDue = outstanding === 0 ? 0 : outstanding + penalties + indemnity;
  return { daysLate, outstanding, penalties, indemnity, totalDue };
}
