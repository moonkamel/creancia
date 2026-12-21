import { describe, expect, it } from 'vitest';
import { composeMessage, renderTemplate, textToHtml, type ComposeInput } from '@/domain/compose';

const base: ComposeInput = {
  kind: 'CONSTAT',
  subject: 'Facture F-1001 : échéance dépassée',
  body: 'Bonjour,\n\nPetit oubli ?',
  asOf: '2026-10-20',
  invoice: { number: 'F-1001', issueDate: '2026-09-01', dueDate: '2026-10-01', outstanding: 480000 },
  charges: null,
  commercialDebtor: true,
  debtorLink: null,
  aiUsed: true,
  onlinePayment: true,
  org: { name: 'Atelier Vert', siren: '732829320', address: '1 rue des Lilas, 75011 Paris', iban: 'FR7630006000011234567890189', bic: null, signature: 'Marie Martin' },
};
const charges = { daysLate: 19, outstanding: 480000, penalties: 12345, indemnity: 4000, totalDue: 496345 };

describe('composeMessage', () => {
  it("sans IA : pas de mention d'intelligence artificielle", () => {
    expect(composeMessage({ ...base, aiUsed: false }).text).not.toContain('intelligence artificielle');
  });

  it('sans paiement en ligne : le lien ne promet pas de payer en ligne', () => {
    const link = 'https://creancia.fr/d/abc.def';
    const { text } = composeMessage({ ...base, debtorLink: link, onlinePayment: false });
    expect(text).toContain(`Pour proposer un échéancier ou nous signaler un problème : ${link}`);
    expect(text).not.toContain('payer en ligne');
  });

  it("lien vers l'espace débiteur après le virement, cliquable en HTML", () => {
    const link = 'https://creancia.fr/d/abc.def';
    const { text, html } = composeMessage({ ...base, debtorLink: link });
    expect(text).toContain(`Pour payer en ligne, proposer un échéancier ou nous signaler un problème : ${link}`);
    expect(text.indexOf('Règlement par virement')).toBeLessThan(text.indexOf(link));
    expect(html).toContain(`<a href="${link}">${link}</a>`);
    expect(composeMessage(base).text).not.toContain('/d/');
  });

  it('constat : faits, courtoisie, mention IA, pas de pénalités', () => {
    const { text, subject, html } = composeMessage(base);
    expect(subject).toBe('Facture F-1001 : échéance dépassée');
    expect(text.startsWith('Bonjour,\n\nPetit oubli ?')).toBe(true);
    expect(text).toContain('Facture : F-1001 du 01/09/2026, échéance le 01/10/2026');
    expect(text).toContain('Montant restant dû : 4 800,00 €');
    expect(text).toContain('IBAN FR76 3000 6000 0112 3456 7890 189');
    expect(text).toContain('réglé cette facture entre-temps');
    expect(text).toContain('rédigé avec l\'aide d\'une intelligence artificielle');
    expect(text).toContain('Marie Martin');
    expect(text).toContain('SIREN 732829320');
    expect(text).not.toContain('Pénalités');
    expect(html).toContain('<br>');
  });

  it('constat : pas de pénalités même si calculées', () => {
    expect(composeMessage({ ...base, charges }).text).not.toContain('L441-10');
  });

  it('relance ferme : pénalités, indemnité et total', () => {
    const { text } = composeMessage({ ...base, kind: 'RELANCE_FERME', charges });
    expect(text).toContain('Pénalités de retard au 20/10/2026 (article L441-10 du code de commerce) : 123,45 €');
    expect(text).toContain('(article D441-5 du code de commerce) : 40,00 €');
    expect(text).toContain('Total dû : 4 963,45 €');
  });

  it('relance ferme sans pénalités ni indemnité', () => {
    const { text } = composeMessage({ ...base, kind: 'RELANCE_FERME', charges: { ...charges, penalties: 0, indemnity: 0, totalDue: 480000 } });
    expect(text).not.toContain('D441-5');
    expect(text).not.toContain('Total dû');
  });

  it('mise en demeure : article 1344, sans phrase de courtoisie', () => {
    const { text } = composeMessage({ ...base, kind: 'MISE_EN_DEMEURE', charges });
    expect(text).toContain('article 1344 du code civil');
    expect(text).not.toContain('entre-temps');
  });
});

describe('outils', () => {
  it('textToHtml échappe', () => expect(textToHtml('<b>&')).toBe('&lt;b&gt;&amp;'));
  it('renderTemplate', () => {
    expect(renderTemplate('Facture {facture} pour {client} ({entreprise})', { client: 'Dupont', entreprise: 'Atelier', facture: 'F-1' }))
      .toBe('Facture F-1 pour Dupont (Atelier)');
  });
});
