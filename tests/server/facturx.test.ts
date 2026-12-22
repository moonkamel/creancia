import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFacturX } from '@/server/invoices/facturx';
import { readPdf } from '@/server/invoices/pdf';
import { buildInvoicePdf, invoiceXml } from '../helpers/facture-pdf';

describe('readPdf', () => {
  it('rend le texte et les données jointes, sans vider le tampon reçu', async () => {
    const bytes = await buildInvoicePdf({ text: 'Facture F-5001\nTotal TTC 1 200,00 €', xml: invoiceXml() });
    const size = bytes.byteLength;
    const r = await readPdf(bytes);
    expect(r).toMatchObject({ text: expect.stringContaining('1 200,00'), xml: expect.stringContaining('CrossIndustryInvoice') });
    expect(bytes.byteLength).toBe(size);
  });
  it('reconnaît le nom de la pièce sans tenir compte de la casse, et ignore les autres', async () => {
    expect(await readPdf(await buildInvoicePdf({ text: 'a', xml: '<x/>', xmlName: 'ZUGFeRD-invoice.xml' }))).toMatchObject({ xml: '<x/>' });
    expect(await readPdf(await buildInvoicePdf({ text: 'a', xml: '<x/>', xmlName: 'autre.xml' }))).toMatchObject({ xml: null });
  });
  it('sans pièce jointe : le texte seul', async () => {
    expect(await readPdf(await buildInvoicePdf({ text: 'Facture F-1' }))).toEqual({ text: expect.stringContaining('Facture F-1'), xml: null });
  });
  it('pdf illisible', async () => {
    expect(await readPdf(new TextEncoder().encode('%PDF-1.4 bidon'))).toEqual({ error: 'ILLISIBLE' });
  });
  it('pdf protégé par un mot de passe', async () => {
    expect(await readPdf(new Uint8Array(readFileSync('tests/fixtures/facture-protegee.pdf')))).toEqual({ error: 'PROTEGE' });
  });
});

describe('parseFacturX', () => {
  it('lit tous les champs', () => {
    expect(parseFacturX(invoiceXml({ buyerEmail: 'compta@dupont.fr', prepaid: '200.50' }))).toEqual({
      kind: 'FACTURE', number: 'F-5001', currency: 'EUR', issueDate: '2026-10-01', dueDate: '2026-10-31', amountTtc: 120000, alreadyPaid: 20050,
      sellerName: 'Atelier Vert', sellerSiren: '732829320', buyerName: 'Dupont BTP', buyerSiren: '552100554', buyerEmail: 'compta@dupont.fr', unconfirmed: [],
    });
  });
  it('SIREN : zéro de tête gardé, SIRET réduit à 9 chiffres, clé fausse écartée', () => {
    expect(parseFacturX(invoiceXml({ buyerId: '012345674' }))?.buyerSiren).toBe('012345674');
    expect(parseFacturX(invoiceXml({ buyerId: '552 100 554 00025' }))?.buyerSiren).toBe('552100554');
    expect(parseFacturX(invoiceXml({ buyerId: '552100555' }))?.buyerSiren).toBeNull();
  });
  it('nature du document', () => {
    const kind = (type: string) => parseFacturX(invoiceXml({ type }))?.kind;
    expect(['380', '386', '381', '261', '325'].map(kind)).toEqual(['FACTURE', 'FACTURE', 'AVOIR', 'AVOIR', 'AUTRE']);
  });
  it('échéance absente, invalide ou multiple', () => {
    expect(parseFacturX(invoiceXml({ due: null }))?.dueDate).toBeNull();
    expect(parseFacturX(invoiceXml({ due: '20261340' }))?.dueDate).toBeNull();
    expect(parseFacturX(invoiceXml({ due: ['20261130', '20261231', '20261031'] }))?.dueDate).toBe('2026-12-31');
  });
  it('nom avec esperluette', () => expect(parseFacturX(invoiceXml({ buyerName: 'Dupont &amp; Fils' }))?.buyerName).toBe('Dupont & Fils'));
  it('montant ou numéro manquant, autre racine, XML cassé : null', () => {
    expect(parseFacturX(invoiceXml({ total: null }))).toBeNull();
    expect(parseFacturX(invoiceXml({ number: '' }))).toBeNull();
    expect(parseFacturX('<Invoice><ID>1</ID></Invoice>')).toBeNull();
    expect(parseFacturX('pas du xml <<')).toBeNull();
  });
  it('entité externe : refusée, aucun fichier lu', () => {
    const xml = invoiceXml({ buyerName: '&f;' }).replace('?>', '?><!DOCTYPE x [<!ENTITY f SYSTEM "file:///etc/passwd">]>');
    expect(parseFacturX(xml)).toBeNull();
  });
});

it('émetteur identifié par son seul numéro de TVA : SIREN retrouvé', () => {
  const xml = invoiceXml().replace(
    /<ram:SpecifiedLegalOrganization>[\s\S]*?<\/ram:SpecifiedLegalOrganization>/,
    '<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">12</ram:ID></ram:SpecifiedTaxRegistration><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">FR32552100554</ram:ID></ram:SpecifiedTaxRegistration>',
  );
  expect(parseFacturX(xml)?.sellerSiren).toBe('552100554');
});
