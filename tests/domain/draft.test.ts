import { describe, expect, it, test } from 'vitest';
import { draftChecks, proposedValues, type ReadInvoice } from '@/domain/draft';

const org = { name: 'SARL Atelier Vert', siren: '732829320', paymentTermsDays: 30 };
const base: ReadInvoice = {
  kind: 'FACTURE', number: 'F-5001', currency: 'EUR', issueDate: '2026-10-01', dueDate: '2026-10-31',
  amountTtc: 120000, alreadyPaid: 0, sellerName: 'Atelier Vert', sellerSiren: '732829320', buyerName: 'Dupont BTP',
  buyerSiren: '552100554', buyerEmail: null, unconfirmed: [],
};

describe('draftChecks', () => {
  test('facture correcte : rien à signaler', () => expect(draftChecks(base, org)).toEqual({ mustAck: [], toCheck: [] }));
  test('rien de lu : rien à signaler', () => expect(draftChecks(null, org)).toEqual({ mustAck: [], toCheck: [] }));
  test('facture fournisseur', () =>
    expect(draftChecks({ ...base, sellerSiren: '552100554', sellerName: 'Bois & Co' }, org).mustAck)
      .toEqual(['Cette facture semble émise par Bois & Co, pas par votre entreprise.']));
  test('facture fournisseur sans SIREN d’émetteur, mais adressée à l’entreprise', () =>
    expect(draftChecks({ ...base, sellerSiren: null, sellerName: 'Bois & Co', buyerSiren: '732829320' }, org).mustAck)
      .toEqual(['Cette facture semble émise par Bois & Co, pas par votre entreprise.']));
  test('émetteur sans SIREN, sous un autre nom : case obligatoire', () =>
    expect(draftChecks({ ...base, sellerSiren: null, sellerName: 'Google Ireland' }, org).mustAck)
      .toEqual(['Cette facture semble émise par Google Ireland, pas par votre entreprise.']));
  test('émetteur sans SIREN, sous le nom de l’entreprise : rien à signaler', () =>
    expect(draftChecks({ ...base, sellerSiren: null, sellerName: 'ATELIER VERT' }, org)).toEqual({ mustAck: [], toCheck: [] }));
  test('émetteur non lu, facture adressée au nom de l’entreprise : case obligatoire', () =>
    expect(draftChecks({ ...base, sellerSiren: null, sellerName: null, buyerSiren: null, buyerName: 'Atelier Vert' }, org).mustAck)
      .toEqual(['Cette facture semble émise par une autre entreprise, pas par votre entreprise.']));
  test('avoir', () => expect(draftChecks({ ...base, kind: 'AVOIR' }, org).mustAck)
    .toEqual(['Ce document semble être un avoir, pas une facture à encaisser.']));
  test('ni facture ni avoir', () => expect(draftChecks({ ...base, kind: 'AUTRE' }, org).mustAck)
    .toEqual(['Ce document ne semble pas être une facture.']));
  test('autre devise', () => expect(draftChecks({ ...base, currency: 'CHF' }, org).mustAck)
    .toEqual(['Cette facture semble libellée en CHF, pas en euros.']));
  test('échéance absente', () => expect(draftChecks({ ...base, dueDate: null }, org).toCheck)
    .toEqual(['Échéance non trouvée : calculée avec votre délai habituel (30 jours).']));
  test('valeurs non retrouvées', () => expect(draftChecks({ ...base, unconfirmed: ['number', 'amountTtc', 'alreadyPaid'] }, org).toCheck)
    .toEqual([
      'Numéro à vérifier : il n’a pas été retrouvé tel quel dans le document.',
      'Montant à vérifier : il n’a pas été retrouvé tel quel dans le document.',
      'Montant déjà payé à vérifier : il n’a pas été retrouvé tel quel dans le document.',
    ]));
});

describe('proposedValues', () => {
  it('reprend les valeurs lues, au format du formulaire', () =>
    expect(proposedValues({ ...base, alreadyPaid: 20050 }, org, [])).toEqual({
      number: 'F-5001', clientName: 'Dupont BTP', clientSiren: '552100554', clientEmail: '', issueDate: '2026-10-01',
      dueDate: '2026-10-31', amountTtc: '1200,00', alreadyPaid: '200,50',
    }));
  it('échéance absente : délai habituel', () =>
    expect(proposedValues({ ...base, dueDate: null }, org, []).dueDate).toBe('2026-10-31'));
  it('client connu au même SIREN : son nom et son e-mail enregistrés', () => {
    const v = proposedValues({ ...base, buyerEmail: 'autre@dupont.fr' }, org, [{ name: 'DUPONT BTP SARL', siren: '552100554', email: 'compta@dupont.fr' }]);
    expect([v.clientName, v.clientEmail]).toEqual(['DUPONT BTP SARL', 'compta@dupont.fr']);
  });
  it('client connu sous le même nom, à la casse et aux accents près', () => {
    const v = proposedValues({ ...base, buyerName: 'dupont  btp' }, org, [{ name: 'Dupont BTP', siren: null, email: null }]);
    expect([v.clientName, v.clientSiren]).toEqual(['Dupont BTP', '552100554']);
  });
  it('même nom mais autre SIREN : ce n’est pas le même client', () =>
    expect(proposedValues({ ...base, buyerName: 'DUPONT BTP' }, org, [{ name: 'Dupont BTP', siren: '732829320', email: 'x@y.fr' }]).clientEmail).toBe(''));
  it('rien de lu : champs vides', () =>
    expect(proposedValues(null, org, [])).toEqual({
      number: '', clientName: '', clientSiren: '', clientEmail: '', issueDate: '', dueDate: '', amountTtc: '', alreadyPaid: '',
    }));
});
