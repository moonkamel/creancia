import { describe, expect, it } from 'vitest';
import { buildStatement, statementCsv } from '@/domain/statement';

const input = {
  number: 'F-1',
  issueDate: '2026-09-01',
  dueDate: '2026-10-01',
  amountTtc: 120000,
  payments: [{ date: '2026-10-20', amount: 20000 }],
  charges: { daysLate: 45, outstanding: 100000, penalties: 1834, indemnity: 4000, totalDue: 105834 },
  asOf: '2026-11-15',
};

describe('décompte', () => {
  it('lignes et soldes', () => {
    const lines = buildStatement(input);
    expect(lines.map((l) => l.label)).toEqual([
      'Facture F-1',
      'Paiement reçu',
      'Pénalités de retard du 02/10/2026 au 15/11/2026',
      'Indemnité forfaitaire de recouvrement',
    ]);
    expect(lines.map((l) => l.balance)).toEqual([120000, 100000, 101834, 105834]);
  });
  it('sans charges ni indemnité', () => {
    const lines = buildStatement({ ...input, charges: { ...input.charges, penalties: 0, indemnity: 0, totalDue: 100000 } });
    expect(lines).toHaveLength(2);
    expect(buildStatement({ ...input, charges: null }).at(-1)?.balance).toBe(100000);
  });
  it('CSV pour Excel', () => {
    const csv = statementCsv(buildStatement(input));
    expect(csv.startsWith('\uFEFFDate;Libellé;Débit;Crédit;Solde\r\n01/09/2026;Facture F-1;1200,00;;1200,00')).toBe(true);
    expect(csv).toContain('\r\n20/10/2026;Paiement reçu;;200,00;1000,00');
  });
});
