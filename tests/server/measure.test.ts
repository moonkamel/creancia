import { describe, expect, it } from 'vitest';
import type { ReadInvoice } from '@/domain/draft';
import { compareReading, parseExpected } from '@/server/invoices/measure';

const read: ReadInvoice = {
  kind: 'FACTURE', number: 'F-12', currency: 'EUR', issueDate: '2026-11-01', dueDate: '2026-12-01', amountTtc: 120000, alreadyPaid: null,
  sellerName: null, sellerSiren: null, buyerName: 'Studio Néon', buyerSiren: null, buyerEmail: null, unconfirmed: [],
};
const expected = { file: 'a.pdf', number: 'F-12', clientName: 'STUDIO NEON', issueDate: '2026-11-01', dueDate: '2026-12-01', amountTtc: 120000 };

describe('mesure de la lecture', () => {
  it('lit le tableau attendu', () => {
    expect(parseExpected('fichier;numero;client;emission;echeance;montant\na.pdf;F-12;STUDIO NEON;01/11/2026;01/12/2026;1 200,00')).toEqual([expected]);
  });
  it('échéance non imprimée : colonne vide', () => {
    expect(parseExpected('fichier;numero;client;emission;echeance;montant\na.pdf;F-12;X;01/11/2026;;10')[0].dueDate).toBeNull();
  });
  it('tout juste, casse et accents ignorés dans le nom', () => {
    expect(compareReading(read, expected)).toEqual({ wrong: [], silent: [] });
  });
  it('une erreur signalée n’est pas une erreur silencieuse', () => {
    expect(compareReading({ ...read, amountTtc: 999, unconfirmed: ['amountTtc'] }, expected)).toEqual({ wrong: ['montant'], silent: [] });
    expect(compareReading({ ...read, amountTtc: 999 }, expected)).toEqual({ wrong: ['montant'], silent: ['montant'] });
  });
  it('un champ laissé vide se voit : jamais silencieux', () => {
    expect(compareReading({ ...read, number: null }, expected)).toEqual({ wrong: ['numéro'], silent: [] });
  });
  it('document non lu : tout est à saisir, rien de silencieux', () => {
    expect(compareReading(null, expected)).toEqual({ wrong: ['numéro', 'client', 'émission', 'échéance', 'montant'], silent: [] });
  });
});
