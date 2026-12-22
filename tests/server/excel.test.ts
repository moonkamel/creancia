import ExcelJS from 'exceljs';
import readXlsx from 'read-excel-file/node';
import { describe, expect, it } from 'vitest';
import { guessMapping, mapRows, parseCsv, type CsvField } from '@/server/import/csv';
import { sheetsToCsv } from '@/server/import/excel';

type Cell = string | number | Date | null | { formula: string; result: number };
const HEAD = ['N° facture', 'Client', 'Date facture', 'Montant TTC'];
const OCT_1 = new Date(Date.UTC(2026, 9, 1));

/** Classeur réellement écrit puis relu, comme le ferait le navigateur. */
async function csvOf(sheets: Record<string, Cell[][]>): Promise<string> {
  const book = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = book.addWorksheet(name);
    rows.forEach((r) => sheet.addRow(r));
  }
  const read = await readXlsx(Buffer.from(await book.xlsx.writeBuffer()));
  return sheetsToCsv(read as Array<{ sheet: string; data: unknown[][] }>);
}

const lines = (csv: string) => csv.split(/\r?\n/).filter(Boolean);

describe('sheetsToCsv', () => {
  it('ignore le titre au-dessus du tableau et garde les valeurs à la française', async () => {
    const csv = await csvOf({ Feuille1: [['Mes factures'], [], HEAD, [1043, 'Dupont', OCT_1, 1200.1]] });
    expect(lines(csv)).toEqual(['N° facture;Client;Date facture;Montant TTC', '1043;Dupont;01/10/2026;1200,1']);
    const parsed = parseCsv(csv);
    const [row] = mapRows(parsed, guessMapping(parsed.headers) as Record<CsvField, number | undefined>, 30);
    expect(row.data).toMatchObject({ number: '1043', issueDate: '2026-10-01', amountTtc: 120010 });
  });

  it('prend le résultat des formules et arrondit au centime', async () => {
    const csv = await csvOf({ F: [HEAD, ['F-1', 'A', OCT_1, { formula: '100*12', result: 1200 }], ['F-2', 'B', OCT_1, 0.1 + 0.2]] });
    expect(lines(csv).slice(1)).toEqual(['F-1;A;01/10/2026;1200', 'F-2;B;01/10/2026;0,3']);
  });

  it('ignore une première feuille sans facture', async () => {
    const csv = await csvOf({ Notes: [['Penser à relancer'], ['Client', 'Dupont']], Factures: [HEAD, ['F-1', 'A', OCT_1, 10]] });
    expect(lines(csv)[0]).toBe('N° facture;Client;Date facture;Montant TTC');
  });

  it('conserve points-virgules, guillemets et retours à la ligne des cellules', async () => {
    const csv = await csvOf({ F: [['N° facture', 'Client', 'Date\nfacture', 'Montant TTC'], ['F-1', 'Dupont ; "Fils"', OCT_1, 10]] });
    const parsed = parseCsv(csv);
    expect(parsed.headers).toEqual(['N° facture', 'Client', 'Date facture', 'Montant TTC']);
    expect(parsed.rows[0][1]).toBe('Dupont ; "Fils"');
  });

  it('sans colonne reconnue, garde la première feuille non vide', () => {
    expect(lines(sheetsToCsv([{ sheet: 'Vide', data: [] }, { sheet: 'A', data: [[null], ['x', 'y'], [1, null]] }]))).toEqual(['x;y', '1;']);
    expect(sheetsToCsv([{ sheet: 'Vide', data: [[null]] }])).toBe('');
  });
});
