import { describe, expect, it } from 'vitest';
import { invoiceDataError, MAX_AMOUNT } from '@/domain/invoice-rules';

const ok = { issueDate: '2026-10-01', dueDate: '2026-10-31', amountTtc: 120000, alreadyPaid: 0 };

describe('invoiceDataError', () => {
  it('facture correcte', () => expect(invoiceDataError(ok)).toBeNull());
  it('paiements inconnus : rien à contrôler', () => expect(invoiceDataError({ ...ok, alreadyPaid: undefined })).toBeNull());
  it('montant nul', () => expect(invoiceDataError({ ...ok, amountTtc: 0 })).toBe('montant nul ou négatif'));
  it('montant démesuré', () => expect(invoiceDataError({ ...ok, amountTtc: MAX_AMOUNT + 1 })).toBe('montant trop élevé (10 000 000 € au plus)'));
  it('échéance la veille de l’émission', () =>
    expect(invoiceDataError({ ...ok, dueDate: '2026-09-30' })).toBe('échéance antérieure à la date de facture'));
  it('déjà payé négatif ou supérieur au montant', () => {
    expect(invoiceDataError({ ...ok, alreadyPaid: -1 })).toBe('montant déjà payé négatif');
    expect(invoiceDataError({ ...ok, alreadyPaid: 120001 })).toBe(
      'montant déjà payé supérieur au montant de la facture (indiquez-le sans les pénalités)',
    );
  });
});
