import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  guessMapping,
  importInvoices,
  mapRows,
  parseCsv,
  parseFrenchAmount,
  parseFrenchDate,
  type CsvField,
} from '@/server/import/csv';
import { createOrg, resetDb } from '../helpers/db';

const excelFr = readFileSync('tests/fixtures/factures-excel-fr.csv', 'utf8');
const virgule = readFileSync('tests/fixtures/factures-virgule.csv', 'utf8');

function fullMapping(text: string) {
  const csv = parseCsv(text);
  return { csv, mapping: guessMapping(csv.headers) as Record<CsvField, number | undefined> };
}

describe('montants et dates au format français', () => {
  it('lit les montants avec espaces, virgule et symbole euro', () => {
    expect(parseFrenchAmount('1\u202f234,56 €')).toBe(123456);
    expect(parseFrenchAmount('1234.56')).toBe(123456);
    expect(() => parseFrenchAmount('abc')).toThrow();
  });

  it('lit les dates françaises et ISO, et refuse les dates impossibles', () => {
    expect(parseFrenchDate('31/12/2026')).toBe('2026-12-31');
    expect(parseFrenchDate('2026-12-31')).toBe('2026-12-31');
    expect(() => parseFrenchDate('31/02/2026')).toThrow();
  });
});

describe('lecture du fichier', () => {
  it('lit un CSV exporté par Excel en français (BOM, point-virgule)', () => {
    const csv = parseCsv(excelFr);
    expect(csv.headers[0]).toBe('N° facture');
    expect(csv.rows).toHaveLength(3);
  });

  it('reconnaît les colonnes', () => {
    const { mapping } = fullMapping(excelFr);
    expect(mapping).toMatchObject({ number: 0, clientName: 1, issueDate: 2, dueDate: 3, amountTtc: 4 });
  });

  it('calcule l’échéance quand elle manque', () => {
    const { csv, mapping } = fullMapping(virgule);
    const [first] = mapRows(csv, mapping, 30);
    expect(first).toMatchObject({ line: 2, ok: true, data: { dueDate: '2026-10-01', amountTtc: 123456, clientEmail: 'compta@dupont.fr' } });
  });

  it('rejette une ligne au montant illisible sans bloquer les autres', () => {
    const { csv, mapping } = fullMapping(virgule);
    const rows = mapRows(csv, mapping, 30);
    expect(rows[1].ok).toBe(false);
    expect(rows[1].error).toMatch(/montant/i);
    expect(rows[1].line).toBe(3);
  });
});

describe('importInvoices', () => {
  beforeEach(resetDb);

  it('ne crée pas de doublon quand on réimporte le même fichier', async () => {
    const org = await createOrg();
    const { csv, mapping } = fullMapping(excelFr);
    const rows = mapRows(csv, mapping, 30);
    expect(await importInvoices(org.id, rows)).toEqual({ created: 3, updated: 0, rejected: 0 });
    expect(await importInvoices(org.id, rows)).toEqual({ created: 0, updated: 3, rejected: 0 });
  });
});

describe('decodeCsvBytes', () => {
  it('lit un CSV Excel enregistré en Windows-1252', async () => {
    const { decodeCsvBytes } = await import('@/server/import/decode');
    const text = decodeCsvBytes(readFileSync('tests/fixtures/factures-windows-1252.csv'));
    const csv = parseCsv(text);
    expect(csv.headers).toEqual(['N° facture', 'Client', 'Date', 'Échéance', 'Montant TTC']);
    expect(csv.rows[0][1]).toBe('Société Néon');
    expect(guessMapping(csv.headers).dueDate).toBe(3);
  });

  it('garde le décodage UTF-8 quand le fichier est en UTF-8', async () => {
    const { decodeCsvBytes } = await import('@/server/import/decode');
    expect(parseCsv(decodeCsvBytes(readFileSync('tests/fixtures/factures-excel-fr.csv'))).headers[3]).toBe('Échéance');
  });
});
