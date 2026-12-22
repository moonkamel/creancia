import { describe, expect, it } from 'vitest';

describe('socle', () => {
  it('exécute les tests', () => {
    expect(1 + 1).toBe(2);
  });

  it("résout l'alias @/", async () => {
    const mod = await import('@/domain/dates');
    expect(typeof mod.addDays).toBe('function');
  });
});
