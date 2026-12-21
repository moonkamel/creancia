import { describe, expect, it } from 'vitest';
import { checkAiBody, checkTemplate } from '@/domain/guards';
import { DEFAULT_STEPS } from '@/domain/scenario';

describe('checkAiBody', () => {
  it('signale une menace de saisie', () => {
    expect(checkAiBody('Nous allons saisir vos biens').join(' ')).toContain('saisir');
  });
  it('signale un montant', () => {
    const v = checkAiBody('Merci de régler 4 800 €').join(' ');
    expect(v).toContain('chiffre');
    expect(v).toContain('€');
  });
  it('mot entier seulement', () => {
    expect(checkAiBody('Le processus suit son cours.')).toEqual([]);
  });
  it('insensible à la casse et aux accents', () => {
    expect(checkAiBody('Un HUISSIER passera').join(' ')).toContain('huissier');
    expect(checkAiBody('Des poursuites pénales').join(' ')).toContain('penales');
  });
  it('refuse vide, lien, adresse, placeholder', () => {
    expect(checkAiBody('  ').length).toBeGreaterThan(0);
    expect(checkAiBody('Voir https://x.fr').length).toBeGreaterThan(0);
    expect(checkAiBody('Écrivez à a@b.fr').length).toBeGreaterThan(0);
    expect(checkAiBody('Bonjour {client}').length).toBeGreaterThan(0);
  });
  it('refuse un texte trop long', () => {
    expect(checkAiBody('a'.repeat(1501)).length).toBeGreaterThan(0);
  });
});

describe('checkTemplate', () => {
  it('signale un placeholder inconnu', () => {
    expect(checkTemplate('Bonjour {client}, {inconnu}').join(' ')).toContain('{inconnu}');
  });
  it('signale une formulation interdite', () => {
    expect(checkTemplate('Nous mandaterons un huissier').join(' ')).toContain('huissier');
  });
  it('modèles par défaut conformes', () => {
    for (const s of DEFAULT_STEPS) {
      expect(checkTemplate(s.subjectTemplate)).toEqual([]);
      expect(checkTemplate(s.bodyTemplate)).toEqual([]);
    }
  });
});
