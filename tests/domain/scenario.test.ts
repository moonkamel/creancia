import { describe, expect, it } from 'vitest';
import { DEFAULT_STEPS, selectStep, type StepKind } from '@/domain/scenario';

const steps = DEFAULT_STEPS.map((s) => ({ id: s.kind, kind: s.kind, offsetDays: s.offsetDays, enabled: true }));
const due = '2026-10-01';
const sel = (today: string, consumed: Array<{ stepId: StepKind; plannedFor: string }> = [], st = steps) =>
  selectStep({ steps: st, dueDate: due, today, consumed });

describe('selectStep', () => {
  it('aucune étape trop tôt', () => {
    expect(sel('2026-09-24')).toBeNull();
  });
  it('rappel la veille de J-5', () => {
    expect(sel('2026-09-25')).toEqual({ stepId: 'RAPPEL', kind: 'RAPPEL', plannedFor: '2026-09-26' });
  });
  it('constat après rappel', () => {
    expect(sel('2026-10-01', [{ stepId: 'RAPPEL', plannedFor: '2026-09-26' }])).toEqual({
      stepId: 'CONSTAT', kind: 'CONSTAT', plannedFor: '2026-10-02',
    });
  });
  it("rattrapage sans mise en demeure d'emblée", () => {
    expect(sel('2026-11-10')).toEqual({ stepId: 'RELANCE_FERME', kind: 'RELANCE_FERME', plannedFor: '2026-11-11' });
  });
  it('écart minimal', () => {
    const consumed = [{ stepId: 'RELANCE_FERME' as const, plannedFor: '2026-11-11' }];
    expect(sel('2026-11-12', consumed)).toBeNull();
    expect(sel('2026-11-15', consumed)).toEqual({ stepId: 'MISE_EN_DEMEURE', kind: 'MISE_EN_DEMEURE', plannedFor: '2026-11-16' });
  });
  it('jamais de retour en arrière', () => {
    const r = sel('2026-10-14', [{ stepId: 'RELANCE', plannedFor: '2026-10-09' }]);
    expect(r).toBeNull();
  });
  it('étape désactivée ignorée', () => {
    const st = steps.map((s) => (s.kind === 'RAPPEL' ? { ...s, enabled: false } : s));
    expect(sel('2026-09-25', [], st)).toBeNull();
  });
  it('DEFAULT_STEPS sans montant', () => {
    expect(DEFAULT_STEPS.map((s) => s.offsetDays)).toEqual([-5, 1, 8, 15, 30]);
    for (const s of DEFAULT_STEPS) {
      expect(s.bodyTemplate).not.toContain('€');
      expect(s.subjectTemplate).not.toContain('€');
    }
  });
});
