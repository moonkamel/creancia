import { describe, expect, it } from 'vitest';
import { isValidIban, normalizeIban } from '@/domain/iban';

describe('iban', () => {
  it('accepte un IBAN français valide', () => {
    expect(isValidIban('FR76 3000 6000 0112 3456 7890 189')).toBe(true);
  });
  it('refuse une clé fausse', () => {
    expect(isValidIban('FR76 3000 6000 0112 3456 7890 188')).toBe(false);
  });
  it('refuse une chaîne vide', () => {
    expect(isValidIban('')).toBe(false);
  });
  it('normalise', () => {
    expect(normalizeIban('fr76 3000 6000 0112 3456 7890 189')).toBe('FR7630006000011234567890189');
  });
});
