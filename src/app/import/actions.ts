'use server';

import { revalidatePath } from 'next/cache';
import { requireOrganisation } from '@/server/session';
import { guessMapping, importAndAudit, mapRows, parseCsv, type CsvField } from '@/server/import/csv';

const MAX_CSV_BYTES = 5 * 1024 * 1024;

export interface Preview {
  headers: string[];
  sample: string[][];
  mapping: Partial<Record<CsvField, number>>;
  total: number;
}

export async function previewCsv(text: string): Promise<Preview | { error: string }> {
  await requireOrganisation();
  if (text.length > MAX_CSV_BYTES) return { error: 'Fichier trop volumineux (5 Mo au maximum).' };
  const csv = parseCsv(text);
  if (csv.headers.length === 0) return { error: 'Ce fichier est vide.' };
  return { headers: csv.headers, sample: csv.rows.slice(0, 5), mapping: guessMapping(csv.headers), total: csv.rows.length };
}

export async function runImport(
  text: string,
  mapping: Record<CsvField, number | undefined>,
): Promise<{ created: number; updated: number; rejected: number; errors: string[] } | { error: string }> {
  const { user, organisation } = await requireOrganisation();
  if (text.length > MAX_CSV_BYTES) return { error: 'Fichier trop volumineux (5 Mo au maximum).' };
  const rows = mapRows(parseCsv(text), mapping, organisation.paymentTermsDays);
  const counts = await importAndAudit(organisation.id, user.email, rows);
  revalidatePath('/');
  return { ...counts, errors: rows.filter((r) => !r.ok).map((r) => r.error ?? '') };
}
