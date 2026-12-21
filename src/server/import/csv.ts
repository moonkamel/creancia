import Papa from 'papaparse';
import { addDays, isValidISODate } from '@/domain/dates';
import type { Cents, ISODate } from '@/domain/types';
import { recordAudit } from '@/server/audit';
import { upsertInvoice, type InvoiceUpsert } from '@/server/repos/invoices';
import { FIELD_LABELS, REQUIRED_FIELDS, type CsvField } from './fields';

export { FIELD_LABELS, REQUIRED_FIELDS, type CsvField };

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

export interface RowResult {
  line: number;
  ok: boolean;
  error?: string;
  data?: InvoiceUpsert;
}

export function parseCsv(text: string): ParsedCsv {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const result = Papa.parse<string[]>(clean, { delimiter, skipEmptyLines: 'greedy' });
  const [headers = [], ...rows] = result.data;
  return { headers: headers.map((h) => h.trim()), rows };
}

function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Synonymes reconnus, du plus précis au plus général. */
const SYNONYMS: Array<[CsvField, string[]]> = [
  ['clientSiren', ['siren', 'siren client']],
  ['clientEmail', ['email', 'e mail', 'mail', 'courriel', 'email client']],
  ['dueDate', ['echeance', 'date d echeance', 'date echeance', 'date limite de paiement']],
  ['alreadyPaid', ['paye', 'deja paye', 'deja regle', 'regle', 'montant regle', 'montant paye']],
  ['amountTtc', ['montant ttc', 'ttc', 'total ttc', 'total', 'montant']],
  ['issueDate', ['date', 'date facture', 'date de facture', 'date d emission']],
  ['clientName', ['client', 'raison sociale', 'nom client', 'societe']],
  ['number', ['n facture', 'no facture', 'numero', 'numero de facture', 'numero facture', 'facture', 'n']],
];

export function guessMapping(headers: string[]): Partial<Record<CsvField, number>> {
  const mapping: Partial<Record<CsvField, number>> = {};
  const used = new Set<number>();
  const normalized = headers.map(normalize);
  for (const [field, words] of SYNONYMS) {
    const idx = normalized.findIndex((h, i) => !used.has(i) && words.includes(h));
    if (idx >= 0) {
      mapping[field] = idx;
      used.add(idx);
    }
  }
  return mapping;
}

export function parseFrenchAmount(s: string): Cents {
  let v = s.replace(/[\s\u00a0\u202f€]/g, '');
  if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(v)) throw new Error(`montant illisible « ${s} »`);
  return Math.round(Number(v) * 100);
}

export function parseFrenchDate(s: string): ISODate {
  const t = s.trim();
  const fr = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const iso = fr ? `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}` : t;
  if (!isValidISODate(iso)) throw new Error(`date illisible « ${s} »`);
  return iso;
}

export function mapRows(
  csv: ParsedCsv,
  mapping: Record<CsvField, number | undefined>,
  defaultTermsDays: number,
): RowResult[] {
  return csv.rows.map((row, i) => {
    const line = i + 2; // ligne 1 = en-têtes
    const cell = (f: CsvField) => (mapping[f] === undefined ? '' : (row[mapping[f] as number] ?? '').trim());
    try {
      for (const f of REQUIRED_FIELDS) {
        if (!cell(f)) throw new Error(`${FIELD_LABELS[f].toLowerCase()} manquant`);
      }
      const issueDate = parseFrenchDate(cell('issueDate'));
      const due = cell('dueDate');
      const data: InvoiceUpsert = {
        number: cell('number'),
        clientName: cell('clientName'),
        issueDate,
        dueDate: due ? parseFrenchDate(due) : addDays(issueDate, defaultTermsDays),
        amountTtc: parseFrenchAmount(cell('amountTtc')),
        alreadyPaid: cell('alreadyPaid') ? parseFrenchAmount(cell('alreadyPaid')) : 0,
        ...(cell('clientSiren') ? { clientSiren: cell('clientSiren').replace(/\s/g, '') } : {}),
        ...(cell('clientEmail') ? { clientEmail: cell('clientEmail') } : {}),
      };
      if (data.amountTtc <= 0) throw new Error('montant nul ou négatif');
      return { line, ok: true, data };
    } catch (e) {
      return { line, ok: false, error: `ligne ${line} : ${(e as Error).message}` };
    }
  });
}

export async function importInvoices(
  orgId: string,
  rows: RowResult[],
): Promise<{ created: number; updated: number; rejected: number }> {
  const counts = { created: 0, updated: 0, rejected: 0 };
  for (const row of rows) {
    if (!row.ok || !row.data) {
      counts.rejected++;
      continue;
    }
    const { created } = await upsertInvoice(orgId, row.data);
    if (created) counts.created++;
    else counts.updated++;
  }
  return counts;
}

export async function importAndAudit(orgId: string, actor: string, rows: RowResult[]) {
  const counts = await importInvoices(orgId, rows);
  await recordAudit(orgId, actor, 'IMPORT_CSV', {
    ...counts,
    errors: rows.filter((r) => !r.ok).map((r) => r.error),
  });
  return counts;
}
