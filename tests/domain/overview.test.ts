import { describe, expect, it } from 'vitest';
import { filterInvoices, invoiceTrack, moneySplit } from '@/domain/overview';

const row = (stage: string, outstanding: number, over: object = {}) => ({ stage, outstanding, clientName: 'Société Générale du Bois', number: 'F-1001', ...over }) as never;

describe('moneySplit', () => {
  it('répartit ce qui reste dû, sans les factures soldées ni les parts vides', () => {
    const parts = moneySplit([row('A_VENIR', 3000), row('EN_RETARD', 5000), row('PRETE', 1000), row('EN_PROCEDURE', 1000), row('SOLDEE', 0)]);
    expect(parts.map((p) => [p.key, p.cents, p.pct])).toEqual([['A_VENIR', 3000, 30], ['EN_RETARD', 6000, 60], ['EN_PROCEDURE', 1000, 10]]);
  });
  it('rien à encaisser : aucune part', () => expect(moneySplit([row('SOLDEE', 0)])).toEqual([]));
});

describe('filterInvoices', () => {
  const all = [row('EN_RETARD', 1), row('PRETE', 1), row('LITIGE', 1), row('EN_PROCEDURE', 1), row('A_VENIR', 1, { number: 'F-2002' }), row('SOLDEE', 0)];
  it('par situation', () => {
    expect(filterInvoices(all, 'TOUTES', '')).toHaveLength(6);
    expect(filterInvoices(all, 'RETARD', '')).toHaveLength(4);
    expect(filterInvoices(all, 'A_VENIR', '')).toHaveLength(1);
    expect(filterInvoices(all, 'SOLDEE', '')).toHaveLength(1);
  });
  it('par client ou numéro, sans tenir compte des accents ni de la casse', () => {
    expect(filterInvoices(all, 'TOUTES', ' generale BOIS ')).toHaveLength(6);
    expect(filterInvoices(all, 'TOUTES', 'f-2002')).toHaveLength(1);
    expect(filterInvoices(all, 'TOUTES', 'absent')).toHaveLength(0);
  });
});

describe('invoiceTrack', () => {
  const states = (o: object) => invoiceTrack({ stage: 'EN_RETARD', overdue: true, sent: [], ...o } as never).map((s) => `${s.label}:${s.state}`);
  it('à venir : l’échéance est la prochaine étape', () =>
    expect(states({ stage: 'A_VENIR', overdue: false, sent: ['RAPPEL'] })).toEqual([
      'Échéance:next', 'Relances:todo', 'Mise en demeure:todo', 'Commissaire de justice:todo', 'Payée:todo',
    ]));
  it('relancée : la mise en demeure est la suivante', () => expect(states({ sent: ['CONSTAT'] }).slice(0, 3)).toEqual(['Échéance:done', 'Relances:done', 'Mise en demeure:next']));
  it('chez le commissaire sans mise en demeure : l’étape sautée n’est pas présentée comme faite', () =>
    expect(states({ stage: 'EN_PROCEDURE', sent: [] })).toEqual(['Échéance:done', 'Commissaire de justice:done', 'Payée:next']));
  it('payée : seulement les étapes franchies', () =>
    expect(states({ stage: 'SOLDEE', overdue: false, sent: [] })).toEqual(['Payée:done']));
});
