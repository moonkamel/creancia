/** Montant en centimes d'euro (entier). */
export type Cents = number;
/** Date métier au format 'YYYY-MM-DD'. */
export type ISODate = string;
export type CommercantStatus = 'OUI' | 'NON' | 'A_CONFIRMER';
/** Taux applicables à un semestre. `start` vaut 'YYYY-01-01' ou 'YYYY-07-01'. */
export interface RatePeriod {
  start: ISODate;
  bceRefiPct: number;
  legalRateProPct: number;
}
export interface PaymentEvent {
  date: ISODate;
  amount: Cents;
}
