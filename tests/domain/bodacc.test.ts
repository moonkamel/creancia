import { describe, expect, it } from 'vitest';
import { latestOpening, type BodaccNotice } from '@/domain/bodacc';

const n = (publishedOn: string, judgmentFamily: string, judgmentNature: string, family = 'collective'): BodaccNotice => ({
  publishedOn, family, judgmentFamily, judgmentNature,
});

describe('latestOpening', () => {
  it("ouverture de redressement judiciaire", () => {
    expect(latestOpening([n('2026-10-02', "Jugement d'ouverture", "Jugement d'ouverture d'une procédure de redressement judiciaire")])).toBe('2026-10-02');
  });
  it('la plus récente des ouvertures', () => {
    expect(
      latestOpening([
        n('2024-08-01', "Jugement d'ouverture", 'Jugement d’ouverture d’une procédure de sauvegarde'),
        n('2026-10-02', 'JUGEMENT D OUVERTURE', ''),
      ]),
    ).toBe('2026-10-02');
  });
  it('clôture postérieure : plus de procédure', () => {
    expect(
      latestOpening([
        n('2026-01-10', "Jugement d'ouverture", "Jugement d'ouverture de liquidation judiciaire"),
        n('2026-06-10', 'Jugement de clôture', "Jugement de clôture pour insuffisance d'actif"),
      ]),
    ).toBeNull();
  });
  it('clôture antérieure à une nouvelle ouverture', () => {
    expect(
      latestOpening([
        n('2025-06-10', 'Jugement de clôture', 'Jugement de clôture pour extinction du passif'),
        n('2026-01-10', "Jugement d'ouverture", "Jugement d'ouverture de liquidation judiciaire"),
      ]),
    ).toBe('2026-01-10');
  });
  it('plan de cession seul, ou autre famille d’annonce', () => {
    expect(latestOpening([n('2026-01-10', 'Jugement arrêtant le plan', 'Jugement arrêtant le plan de cession')])).toBeNull();
    expect(latestOpening([n('2026-01-10', "Jugement d'ouverture", '', 'immatriculation')])).toBeNull();
    expect(latestOpening([])).toBeNull();
  });
});
