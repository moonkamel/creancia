import { addDays, daysBetween } from './dates';
import type { Cents, ISODate, PaymentEvent } from './types';

/**
 * Part encaissée (en %) des factures échues il y a 30 à 180 jours (bornes incluses),
 * en ne comptant que les paiements reçus au plus tard à `asOf`. `null` sans facture.
 */
export function recoveryRate(
  invoices: Array<{ amountTtc: Cents; dueDate: ISODate; payments: PaymentEvent[] }>,
  asOf: ISODate,
): number | null {
  const from = addDays(asOf, -180);
  const to = addDays(asOf, -30);
  let due = 0;
  let paid = 0;
  for (const i of invoices) {
    if (i.dueDate < from || i.dueDate > to) continue;
    due += i.amountTtc;
    paid += Math.min(i.amountTtc, i.payments.filter((p) => p.date <= asOf).reduce((s, p) => s + p.amount, 0));
  }
  return due === 0 ? null : Math.round((paid / due) * 100);
}

/** Délai moyen (en jours) entre l'échéance et l'obtention du titre exécutoire. */
export function averageDelayToTitle(items: Array<{ dueDate: ISODate; titleOn: ISODate }>): number | null {
  if (items.length === 0) return null;
  return Math.round(items.reduce((s, i) => s + daysBetween(i.dueDate, i.titleOn), 0) / items.length);
}
