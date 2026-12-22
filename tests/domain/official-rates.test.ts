import { describe, expect, it } from 'vitest';
import { missingSemester, OFFICIAL_RATES } from '@/domain/official-rates';

describe('taux officiels', () => {
  it('couvrent sans trou tous les semestres depuis juillet 2021 (prescription de 5 ans)', () => {
    const expected = [];
    for (let y = 2021; y <= 2027; y++) for (const m of ['01', '07']) expected.push(`${y}-${m}-01`);
    expect(OFFICIAL_RATES.map((r) => r.start)).toEqual(expected.slice(1, 1 + OFFICIAL_RATES.length));
  });
  it('valeurs des semestres de 2026', () => {
    expect(OFFICIAL_RATES.find((r) => r.start === '2026-01-01')).toMatchObject({ bceRefiPct: 2.15, legalRateProPct: 2.62 });
    expect(OFFICIAL_RATES.find((r) => r.start === '2026-07-01')).toMatchObject({ bceRefiPct: 2.4, legalRateProPct: 2.75 });
  });
});

describe('missingSemester', () => {
  const full = { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 2.75 };
  it('prévient 15 jours avant un semestre sans taux', () => {
    expect(missingSemester([full], '2026-12-15')).toBeNull();
    expect(missingSemester([full], '2026-12-20')).toBe('2027-01-01');
  });
  it('un taux légal manquant compte aussi', () => {
    expect(missingSemester([full, { start: '2027-01-01', bceRefiPct: 2.9, legalRateProPct: null }], '2027-01-05')).toBe('2027-01-01');
  });
  it('semestre en cours absent', () => {
    expect(missingSemester([], '2026-12-15')).toBe('2026-07-01');
  });
});
