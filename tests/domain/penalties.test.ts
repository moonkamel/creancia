import { describe, expect, it } from 'vitest';
import { computeLateCharges, MissingRateError, type LateChargesInput } from '@/domain/penalties';
import type { RatePeriod } from '@/domain/types';

const H1_2026: RatePeriod = { start: '2026-01-01', bceRefiPct: 2.15, legalRateProPct: 3.0 };
const H2_2026: RatePeriod = { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3.0 };

const base: LateChargesInput = {
  amountTtc: 1_000_000,
  dueDate: '2026-03-31',
  asOf: '2026-04-30',
  payments: [],
  debtorCommercant: 'OUI',
  contractRatePct: null,
  rates: [H1_2026, H2_2026],
};

describe('computeLateCharges', () => {
  it('30 jours de retard, sans clause', () => {
    expect(computeLateCharges(base)).toEqual({
      daysLate: 30,
      outstanding: 1_000_000,
      penalties: 9_986,
      indemnity: 4_000,
      totalDue: 1_013_986,
    });
  });

  it('change de taux au 1er juillet', () => {
    const r = computeLateCharges({ ...base, dueDate: '2026-06-20', asOf: '2026-07-10' });
    expect(r.penalties).toBe(6_726);
  });

  it('applique le plancher de 3 × taux légal quand la clause est inférieure', () => {
    const r = computeLateCharges({ ...base, contractRatePct: 5 });
    expect(r.penalties).toBe(7_397);
  });

  it('calcule les pénalités sur le solde après un paiement partiel', () => {
    const r = computeLateCharges({ ...base, payments: [{ date: '2026-04-15', amount: 600_000 }] });
    expect(r).toMatchObject({ outstanding: 400_000, penalties: 6_990, totalDue: 410_990 });
  });

  it("ne compte rien tant que la facture n'est pas échue", () => {
    const r = computeLateCharges({ ...base, asOf: base.dueDate });
    expect(r).toMatchObject({ daysLate: 0, penalties: 0, indemnity: 0, totalDue: 1_000_000 });
  });

  it('ne réclame plus rien sur une facture soldée', () => {
    const r = computeLateCharges({ ...base, payments: [{ date: '2026-04-10', amount: 1_000_000 }] });
    expect(r).toMatchObject({ outstanding: 0, totalDue: 0 });
  });

  it("n'applique ni pénalités ni indemnité à un débiteur non commerçant sans clause", () => {
    const r = computeLateCharges({ ...base, debtorCommercant: 'NON' });
    expect(r).toMatchObject({ penalties: 0, indemnity: 0 });
  });

  it('refuse de calculer quand un taux de référence manque', () => {
    expect(() => computeLateCharges({ ...base, asOf: '2027-01-05' })).toThrow(MissingRateError);
  });
});

describe('taux légal pas encore publié', () => {
  const rates: RatePeriod[] = [{ start: '2027-01-01', bceRefiPct: 2.9, legalRateProPct: null }];
  const late = { ...base, dueDate: '2027-01-10', asOf: '2027-02-09', rates };
  it('sans clause : le taux de la BCE suffit', () => {
    // 10 000 € × 12,90 % × 30 / 365
    expect(computeLateCharges(late).penalties).toBe(10_603);
  });
  it('avec clause : plancher inconnu, donc aucun montant', () => {
    expect(() => computeLateCharges({ ...late, contractRatePct: 15 })).toThrow(MissingRateError);
  });
});
