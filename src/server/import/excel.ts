// Sans dépendance serveur : importable depuis les composants client.
import Papa from 'papaparse';
import { guessMapping } from './fields';

export interface Sheet {
  sheet: string;
  data: unknown[][];
}

const pad = (n: number) => String(n).padStart(2, '0');

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  // Les dates d'un classeur n'ont pas de fuseau : elles sont lues à minuit UTC.
  if (value instanceof Date) return `${pad(value.getUTCDate())}/${pad(value.getUTCMonth() + 1)}/${value.getUTCFullYear()}`;
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100).replace('.', ',');
  }
  return String(value).replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/** Assez de colonnes reconnues pour être l'en-tête d'un tableau de factures. */
const isHeader = (row: string[]) => Object.keys(guessMapping(row)).length >= 3;

/**
 * Classeur Excel → CSV à point-virgules, pour suivre ensuite le même chemin qu'un import CSV.
 * Les exports ont souvent un titre au-dessus du tableau, ou une première feuille de notes : on les saute.
 */
export function sheetsToCsv(sheets: Sheet[]): string {
  const tables = sheets.map((s) => s.data.map((row) => row.map(cellText)));
  const filled = (row: string[]) => row.some((c) => c !== '');
  const table = tables.find((t) => t.some(isHeader)) ?? tables.find((t) => t.some(filled));
  if (!table) return '';
  const recognised = table.findIndex(isHeader);
  const start = recognised >= 0 ? recognised : table.findIndex(filled);
  return Papa.unparse(table.slice(start), { delimiter: ';' });
}
