import type { StepKind } from './scenario';
import type { Cents } from './types';

/** Situation d'une facture telle que le dirigeant la voit. */
export type Stage = 'A_VENIR' | 'EN_RETARD' | 'LITIGE' | 'PRETE' | 'EN_PROCEDURE' | 'SOLDEE';

export type SplitKey = 'A_VENIR' | 'EN_RETARD' | 'LITIGE' | 'EN_PROCEDURE';

export const SPLIT_LABELS: Record<SplitKey, string> = {
  A_VENIR: 'À venir',
  EN_RETARD: 'En retard',
  LITIGE: 'En litige',
  EN_PROCEDURE: 'Chez le commissaire',
};

/** Répartition de ce qui reste à encaisser. */
export function moneySplit(rows: Array<{ stage: Stage; outstanding: Cents }>): Array<{ key: SplitKey; cents: Cents; pct: number }> {
  const total = rows.reduce((s, r) => s + r.outstanding, 0);
  if (total === 0) return [];
  return (Object.keys(SPLIT_LABELS) as SplitKey[])
    .map((key) => {
      const cents = rows.filter((r) => (r.stage === 'PRETE' ? 'EN_RETARD' : r.stage) === key).reduce((s, r) => s + r.outstanding, 0);
      return { key, cents, pct: (cents / total) * 100 };
    })
    .filter((p) => p.cents > 0);
}

export type InvoiceFilter = 'TOUTES' | 'RETARD' | 'A_VENIR' | 'SOLDEE';

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterInvoices<T extends { stage: Stage; clientName: string; number: string }>(rows: T[], filter: InvoiceFilter, query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    const group = r.stage === 'A_VENIR' || r.stage === 'SOLDEE' ? r.stage : 'RETARD';
    if (filter !== 'TOUTES' && filter !== group) return false;
    const text = fold(`${r.clientName} ${r.number}`);
    return words.every((w) => text.includes(w));
  });
}

export interface TrackStep {
  label: string;
  state: 'done' | 'next' | 'todo';
}

/** Chemin d'une facture jusqu'au paiement. Une étape sautée disparaît : elle ne doit pas passer pour faite. */
export function invoiceTrack(i: { stage: Stage; overdue: boolean; sent: StepKind[] }): TrackStep[] {
  const steps = [
    { label: 'Échéance', reached: i.overdue },
    { label: 'Relances', reached: i.sent.some((k) => k !== 'RAPPEL' && k !== 'MISE_EN_DEMEURE') },
    { label: 'Mise en demeure', reached: i.sent.includes('MISE_EN_DEMEURE') },
    { label: 'Commissaire de justice', reached: i.stage === 'EN_PROCEDURE' },
    { label: 'Payée', reached: i.stage === 'SOLDEE' },
  ];
  const last = steps.map((s) => s.reached).lastIndexOf(true);
  return steps
    .map((s, n) => ({ label: s.label, state: s.reached ? 'done' : n === last + 1 ? 'next' : 'todo', skipped: !s.reached && n < last }) as TrackStep & { skipped: boolean })
    .filter((s) => !s.skipped)
    .map(({ label, state }) => ({ label, state }));
}
