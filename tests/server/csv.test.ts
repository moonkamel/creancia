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
import { prisma } from '@/server/db';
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

describe('incohérences signalées ligne par ligne', () => {
  const csvOf = (lines: string[]) => fullMapping(['N° facture;Client;Date;Échéance;Montant TTC;Déjà payé', ...lines].join('\n'));

  it('échéance antérieure à la date de facture', () => {
    const { csv, mapping } = csvOf(['F-1;Dupont;10/10/2026;01/10/2026;100,00;0']);
    expect(mapRows(csv, mapping, 30)[0]).toMatchObject({ ok: false, error: 'ligne 2 : échéance antérieure à la date de facture' });
  });

  it('déjà payé supérieur au montant, ou négatif', () => {
    const { csv, mapping } = csvOf(['F-1;Dupont;01/10/2026;31/10/2026;100,00;150,00', 'F-2;Dupont;01/10/2026;31/10/2026;100,00;-5,00']);
    const rows = mapRows(csv, mapping, 30);
    expect(rows[0]).toMatchObject({ ok: false, error: 'ligne 2 : montant déjà payé supérieur au montant de la facture (indiquez-le sans les pénalités)' });
    expect(rows[1]).toMatchObject({ ok: false, error: 'ligne 3 : montant déjà payé négatif' });
  });

  it('montant hors limites', () => {
    const { csv, mapping } = csvOf(['F-1;Dupont;01/10/2026;31/10/2026;30 000 000,00;0']);
    expect(mapRows(csv, mapping, 30)[0]).toMatchObject({ ok: false, error: 'ligne 2 : montant trop élevé (10 000 000 € au plus)' });
  });

  it('même numéro de facture deux fois dans le fichier : la seconde ligne est rejetée', () => {
    const { csv, mapping } = csvOf(['F-1;Dupont;01/10/2026;31/10/2026;100,00;0', 'F-1;Martin;02/10/2026;01/11/2026;200,00;0']);
    const rows = mapRows(csv, mapping, 30);
    expect(rows[0].ok).toBe(true);
    expect(rows[1]).toMatchObject({ ok: false, error: 'ligne 3 : numéro F-1 déjà présent ligne 2' });
  });
});

describe('importInvoices', () => {
  beforeEach(resetDb);

  it('ne crée pas de doublon quand on réimporte le même fichier', async () => {
    const org = await createOrg();
    const { csv, mapping } = fullMapping(excelFr);
    const rows = mapRows(csv, mapping, 30);
    expect(await importInvoices(org.id, rows)).toEqual({ created: 3, updated: 0, rejected: 0, keptPaid: [] });
    expect(await importInvoices(org.id, rows)).toEqual({ created: 0, updated: 3, rejected: 0, keptPaid: [] });
  });

  it('une erreur en cours d’import n’en laisse aucune partie en base', async () => {
    const org = await createOrg();
    const row = (number: string, amountTtc: number) => ({
      line: 2, ok: true,
      data: { number, clientName: 'Dupont', issueDate: '2026-10-01', dueDate: '2026-10-31', amountTtc, alreadyPaid: 0 },
    });
    // 3 milliards de centimes dépassent la colonne : la base refuse la seconde facture.
    await expect(importInvoices(org.id, [row('F-1', 10000), row('F-2', 3_000_000_000)])).rejects.toThrow();
    expect(await prisma.invoice.count()).toBe(0);
    expect(await prisma.client.count()).toBe(0);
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

describe('réimport sans information de paiement', () => {
  beforeEach(resetDb);

  const file = (paid: string | null) =>
    parseCsv(['N° facture;Client;Date facture;Montant TTC' + (paid === null ? '' : ';Déjà payé'), 'F-1;Dupont;01/09/2026;1000,00' + (paid === null ? '' : `;${paid}`)].join('\n'));
  const load = async (orgId: string, paid: string | null, lower = false) => {
    const csv = file(paid);
    return importInvoices(orgId, mapRows(csv, guessMapping(csv.headers) as never, 30), lower);
  };

  it.each([['colonne absente', null], ['cellule vide', '']])('%s : une facture payée le reste', async (_, paid) => {
    const org = await createOrg();
    await load(org.id, '1000,00');
    expect((await load(org.id, paid)).keptPaid).toEqual([]);
    expect(await prisma.payment.findMany({ select: { amount: true } })).toEqual([{ amount: 100_000 }]);
  });

  it('0 explicite : conservé et signalé, appliqué seulement sur confirmation', async () => {
    const org = await createOrg();
    await load(org.id, '1000,00');
    expect((await load(org.id, '0')).keptPaid).toEqual([{ number: 'F-1', recorded: 100_000, file: 0 }]);
    expect(await prisma.payment.count()).toBe(1);
    expect((await load(org.id, '0', true)).keptPaid).toEqual([]);
    expect(await prisma.payment.count()).toBe(0);
  });
});
