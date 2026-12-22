import { describe, expect, it } from 'vitest';
import { buildSchedule, evaluateProposal, installmentStatus, planProgress } from '@/domain/plan';

describe('buildSchedule', () => {
  it('mensualités égales, la dernière absorbe l’arrondi, fin de mois respectée', () => {
    expect(buildSchedule(100000, 3, '2027-01-31')).toEqual([
      { rank: 1, dueDate: '2027-01-31', amount: 33333 },
      { rank: 2, dueDate: '2027-02-28', amount: 33333 },
      { rank: 3, dueDate: '2027-03-31', amount: 33334 },
    ]);
  });
});

describe('evaluateProposal', () => {
  const today = '2026-11-15';
  it('accepte automatiquement dans la limite', () => {
    expect(evaluateProposal({ count: 3, firstDate: '2026-11-20', today, maxAuto: 3 })).toEqual({ ok: true, decision: 'AUTO' });
  });
  it('soumet à l’entreprise au-delà de la limite', () => {
    expect(evaluateProposal({ count: 4, firstDate: '2026-11-20', today, maxAuto: 3 })).toEqual({ ok: true, decision: 'A_VALIDER' });
    expect(evaluateProposal({ count: 2, firstDate: '2026-11-20', today, maxAuto: 0 })).toEqual({ ok: true, decision: 'A_VALIDER' });
  });
  it('refuse un nombre de mensualités hors de 2 à 6', () => {
    for (const count of [1, 7, 2.5]) {
      expect(evaluateProposal({ count, firstDate: '2026-11-20', today, maxAuto: 3 })).toEqual({ ok: false, error: 'Choisissez entre 2 et 6 mensualités.' });
    }
  });
  it('refuse une première échéance hors des 30 prochains jours', () => {
    const error = 'La première échéance doit tomber dans les 30 prochains jours.';
    expect(evaluateProposal({ count: 3, firstDate: today, today, maxAuto: 3 })).toEqual({ ok: false, error });
    expect(evaluateProposal({ count: 3, firstDate: '2026-12-16', today, maxAuto: 3 })).toEqual({ ok: false, error });
    expect(evaluateProposal({ count: 3, firstDate: '2026-12-15', today, maxAuto: 3 }).ok).toBe(true);
    expect(evaluateProposal({ count: 3, firstDate: 'n’importe quoi', today, maxAuto: 3 })).toEqual({ ok: false, error });
  });
});

describe('planProgress', () => {
  const installments = [
    { dueDate: '2027-02-01', amount: 50000 },
    { dueDate: '2027-03-01', amount: 50000 },
  ];
  it('mensualité impayée : en cours pendant 5 jours, rompu ensuite', () => {
    expect(planProgress({ installments, paidSinceStart: 0, today: '2027-02-06' })).toBe('EN_COURS');
    expect(planProgress({ installments, paidSinceStart: 0, today: '2027-02-07' })).toBe('ROMPU');
  });
  it('tout réglé, même en avance : terminé', () => {
    expect(planProgress({ installments, paidSinceStart: 100000, today: '2027-01-15' })).toBe('TERMINE');
  });
  it('seule la première mensualité payée : rompu après la seconde + 5 jours', () => {
    expect(planProgress({ installments, paidSinceStart: 50000, today: '2027-03-06' })).toBe('EN_COURS');
    expect(planProgress({ installments, paidSinceStart: 50000, today: '2027-03-07' })).toBe('ROMPU');
  });
});

describe('installmentStatus', () => {
  it('payée, en retard, à venir ; mensualité n° avant acceptation', () => {
    expect(installmentStatus('ACCEPTE', { rank: 1, dueDate: '2026-11-01', remaining: 0 }, '2026-11-15')).toEqual({ label: 'Payée', tone: 'ok' });
    expect(installmentStatus('ACCEPTE', { rank: 2, dueDate: '2026-11-10', remaining: 30000 }, '2026-11-15')).toEqual({ label: 'En retard', tone: 'late' });
    expect(installmentStatus('ACCEPTE', { rank: 3, dueDate: '2026-12-10', remaining: 30000 }, '2026-11-15')).toEqual({ label: 'À venir', tone: 'neutral' });
    expect(installmentStatus('ACCEPTE', { rank: 3, dueDate: '2026-11-15', remaining: 30000 }, '2026-11-15')).toEqual({ label: 'À venir', tone: 'neutral' });
    expect(installmentStatus('EN_ATTENTE', { rank: 2, dueDate: '2026-11-10', remaining: 30000 }, '2026-11-15')).toEqual({ label: 'Mensualité 2', tone: 'neutral' });
  });
});
