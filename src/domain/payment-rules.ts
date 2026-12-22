import { formatEuros, frDate } from './compose';
import type { Cents, ISODate } from './types';

/** Contrôle d'un paiement saisi à la main sur la fiche ; null s'il est acceptable. */
export function manualPaymentError(p: {
  date: ISODate;
  amount: Cents;
  issueDate: ISODate;
  remaining: Cents;
  /** Pénalités et indemnité dues en plus du principal. */
  charges?: Cents;
  today: ISODate;
}): string | null {
  const charges = p.charges ?? 0;
  if (p.remaining <= 0) return 'Cette facture est déjà soldée.';
  if (p.date > p.today) return 'La date du paiement ne peut pas être dans le futur.';
  if (p.date < p.issueDate) return `La date du paiement précède l’émission de la facture (${frDate(p.issueDate)}).`;
  if (charges > 0 && p.amount > p.remaining + charges) {
    return `Le montant dépasse le total dû, pénalités comprises (${formatEuros(p.remaining + charges)}).`;
  }
  if (charges <= 0 && p.amount > p.remaining) return `Le montant dépasse le reste dû (${formatEuros(p.remaining)}).`;
  return null;
}
