import { describe, expect, it } from 'vitest';
import { matchCredit, type BankInvoice } from '@/domain/bank-match';

const inv = (o: Partial<BankInvoice> = {}): BankInvoice => ({ id: 'a', number: 'F-2026-001', clientName: 'SARL Dupont BTP', outstanding: 120000, issueDate: '2026-09-01', ...o });
const credit = (label: string, amount = 120000, date = '2026-11-10') => ({ label, amount, date });
const b = inv({ id: 'b', number: 'F-2026-002', outstanding: 30000 });

describe('rapprochement d’un virement', () => {
  it.each(['VIR SEPA DUPONT BTP F-2026-001', 'VIR DUPONT /RFB/F2026001', 'VIR INST DUPONT FACTURE F 2026 001 MERCI', 'vir dupont f-2026/001'])('numéro reconnu : %s', (label) => {
    expect(matchCredit(credit(label), [inv(), b])).toEqual({ kind: 'AUTO', allocations: [{ invoiceId: 'a', amount: 120000 }] });
  });
  it('paiement partiel : automatique seulement si le client est nommé aussi', () => {
    expect(matchCredit(credit('VIR DUPONT BTP F-2026-001', 50000), [inv()])).toEqual({ kind: 'AUTO', allocations: [{ invoiceId: 'a', amount: 50000 }] });
    expect(matchCredit(credit('VIR F-2026-001', 50000), [inv()])).toEqual({ kind: 'DEMANDER', candidates: ['a'] });
  });
  it('une date du libellé n’est pas prise pour un paiement partiel', () => {
    expect(matchCredit(credit('REMISE CB 2026-12-15 CONTRAT 778', 8550, '2026-12-16'), [inv({ number: '2026-12' })])).toEqual({ kind: 'DEMANDER', candidates: ['a'] });
  });
  it('un numéro voisin n’est pas pris pour un autre', () => {
    expect(matchCredit(credit('VIR F-2026-0012', 777), [inv()])).toBeNull();
    expect(matchCredit(credit('VIR AF-2026-001', 777), [inv()])).toBeNull();
  });
  it('un seul virement pour plusieurs factures : réparti si le total tombe juste, sinon demandé', () => {
    expect(matchCredit(credit('VIR F-2026-001 F-2026-002', 150000), [inv(), b])).toEqual({
      kind: 'AUTO', allocations: [{ invoiceId: 'a', amount: 120000 }, { invoiceId: 'b', amount: 30000 }],
    });
    expect(matchCredit(credit('VIR F-2026-001 F-2026-002', 90000), [inv(), b])).toEqual({ kind: 'DEMANDER', candidates: ['a', 'b'] });
  });
  it('montant supérieur au reste dû : demandé', () => {
    expect(matchCredit(credit('VIR F-2026-001', 130000), [inv()])).toEqual({ kind: 'DEMANDER', candidates: ['a'] });
  });
  it('numéro trop court : seulement si le montant est exact', () => {
    const short = inv({ number: '12' });
    expect(matchCredit(credit('VIR 12 RUE', 5000), [short])).toBeNull();
    expect(matchCredit(credit('VIR FACT 12'), [short])).toEqual({ kind: 'AUTO', allocations: [{ invoiceId: 'a', amount: 120000 }] });
  });
  it('nom du client sans numéro : jamais automatique', () => {
    expect(matchCredit(credit('VIR SEPA DUPONT BTP'), [inv(), b])).toEqual({ kind: 'DEMANDER', candidates: ['a'] });
    expect(matchCredit(credit('VIR SEPA DUPONT BTP', 99900), [inv(), b])).toEqual({ kind: 'DEMANDER', candidates: ['a', 'b'] });
    expect(matchCredit(credit('VIR SEPA DUPONT JEAN', 99900), [inv(), b])).toBeNull();
  });
  it('montant exact d’un payeur inconnu : demandé, sauf si trop de factures ont ce montant', () => {
    expect(matchCredit(credit('VIR HOLDING XY'), [inv(), b])).toEqual({ kind: 'DEMANDER', candidates: ['a'] });
    expect(matchCredit(credit('VIR HOLDING XY'), ['1', '2', '3', '4'].map((id) => inv({ id, number: `F-2026-10${id}` })))).toBeNull();
  });
  it('sans rapport : ignoré', () => {
    expect(matchCredit(credit('VIR SALAIRE', 777), [inv(), b])).toBeNull();
    expect(matchCredit(credit('STRIPE PAYOUT DUPONT BTP'), [inv()])).toBeNull();
    expect(matchCredit(credit('VIR F-2026-001', 120000, '2026-08-01'), [inv()])).toBeNull();
    expect(matchCredit(credit('VIR F-2026-001', 0), [inv()])).toBeNull();
  });
  it('numéro d’une facture déjà soldée : le virement ne vise pas les autres', () => {
    expect(matchCredit(credit('VIR DUPONT BTP F-2026-001', 30000), [inv({ outstanding: 0 }), b])).toBeNull();
  });
});
