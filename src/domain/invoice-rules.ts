import type { Cents, ISODate } from './types';

/** 10 millions d'euros : au-delà, sûrement une erreur de saisie (et la base ne pourrait pas l'enregistrer). */
export const MAX_AMOUNT: Cents = 1_000_000_000;

/** Contrôles communs à l'import d'un fichier et à la vérification d'une facture. Renvoie l'erreur, ou null. */
export function invoiceDataError(d: { issueDate: ISODate; dueDate: ISODate; amountTtc: Cents; alreadyPaid?: Cents }): string | null {
  if (d.amountTtc <= 0) return 'montant nul ou négatif';
  if (d.amountTtc > MAX_AMOUNT) return 'montant trop élevé (10 000 000 € au plus)';
  if (d.dueDate < d.issueDate) return 'échéance antérieure à la date de facture';
  const paid = d.alreadyPaid ?? 0;
  if (paid < 0) return 'montant déjà payé négatif';
  if (paid > d.amountTtc) return 'montant déjà payé supérieur au montant de la facture (indiquez-le sans les pénalités)';
  return null;
}
