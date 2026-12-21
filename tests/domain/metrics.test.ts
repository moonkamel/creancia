import { describe, expect, it } from 'vitest';
import { averageDelayToTitle, recoveryRate } from '@/domain/metrics';

describe('indicateurs de recouvrement', () => {
  const asOf = '2026-12-21';
  it('taux encaissé sur les factures échues de 1 à 6 mois', () => {
    const due = '2026-10-22'; // il y a 60 jours
    expect(
      recoveryRate(
        [
          { amountTtc: 100000, dueDate: due, payments: [{ date: '2026-11-01', amount: 100000 }] },
          { amountTtc: 100000, dueDate: due, payments: [{ date: '2026-11-01', amount: 50000 }] },
          { amountTtc: 100000, dueDate: '2026-12-11', payments: [] }, // échue il y a 10 jours : exclue
        ],
        asOf,
      ),
    ).toBe(75);
  });
  it('les paiements postérieurs à la date de calcul ne comptent pas', () => {
    expect(recoveryRate([{ amountTtc: 100000, dueDate: '2026-10-22', payments: [{ date: '2026-12-22', amount: 100000 }] }], asOf)).toBe(0);
  });
  it('sans facture : null', () => {
    expect(recoveryRate([], asOf)).toBeNull();
  });
  it("délai moyen de l'échéance au titre", () => {
    expect(averageDelayToTitle([{ dueDate: '2026-01-01', titleOn: '2026-03-02' }])).toBe(60);
    expect(averageDelayToTitle([])).toBeNull();
  });
});
