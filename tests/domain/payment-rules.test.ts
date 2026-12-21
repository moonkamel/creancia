import { describe, expect, it } from 'vitest';
import { formatEuros } from '@/domain/compose';
import { manualPaymentError } from '@/domain/payment-rules';

const base = { issueDate: '2026-09-01', remaining: 90000, today: '2026-11-15' };

describe('paiement saisi à la main', () => {
  it('accepte un paiement daté entre l’émission et aujourd’hui, dans la limite du reste dû', () => {
    expect(manualPaymentError({ ...base, date: '2026-11-15', amount: 90000 })).toBeNull();
    expect(manualPaymentError({ ...base, date: '2026-09-01', amount: 100 })).toBeNull();
  });
  it('refuse une date future', () => {
    expect(manualPaymentError({ ...base, date: '2026-11-16', amount: 100 })).toBe('La date du paiement ne peut pas être dans le futur.');
  });
  it('refuse une date antérieure à l’émission', () => {
    expect(manualPaymentError({ ...base, date: '2026-08-31', amount: 100 })).toBe(
      'La date du paiement précède l’émission de la facture (01/09/2026).',
    );
  });
  it('refuse un montant supérieur au reste dû', () => {
    expect(manualPaymentError({ ...base, date: '2026-11-15', amount: 90001 })).toBe(`Le montant dépasse le reste dû (${formatEuros(90000)}).`);
  });
  it('refuse un paiement sur une facture soldée', () => {
    expect(manualPaymentError({ ...base, remaining: 0, date: '2026-11-15', amount: 100 })).toBe('Cette facture est déjà soldée.');
  });
});
