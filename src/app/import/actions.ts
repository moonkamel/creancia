'use server';

import { revalidatePath } from 'next/cache';
import { requireOrganisation } from '@/server/session';
import { guessMapping, importAndAudit, mapRows, parseCsv, type CsvField, type ImportCounts } from '@/server/import/csv';

const MAX_CSV_BYTES = 5 * 1024 * 1024;

export interface Preview {
  headers: string[];
  sample: string[][];
  mapping: Partial<Record<CsvField, number>>;
  total: number;
}

export async function previewCsv(text: string): Promise<Preview | { error: string }> {
  await requireOrganisation('suivre');
  if (text.length > MAX_CSV_BYTES) return { error: 'Fichier trop volumineux (5 Mo au maximum).' };
  const csv = parseCsv(text);
  if (csv.headers.length === 0) return { error: 'Ce fichier est vide.' };
  return { headers: csv.headers, sample: csv.rows.slice(0, 5), mapping: guessMapping(csv.headers), total: csv.rows.length };
}

const OTHER_COMPANY = "Vous avez changé d'entreprise dans un autre onglet : rien n'a été ajouté. Rechargez la page.";

/** `shownOrgId` : entreprise affichée quand la page a été ouverte. */
export async function runImport(
  shownOrgId: string,
  text: string,
  mapping: Record<CsvField, number | undefined>,
  lowerPaid = false,
): Promise<(ImportCounts & { errors: string[] }) | { error: string }> {
  const { user, organisation } = await requireOrganisation('suivre');
  if (shownOrgId !== organisation.id) return { error: OTHER_COMPANY };
  if (text.length > MAX_CSV_BYTES) return { error: 'Fichier trop volumineux (5 Mo au maximum).' };
  const rows = mapRows(parseCsv(text), mapping, organisation.paymentTermsDays);
  let counts;
  try {
    counts = await importAndAudit(organisation.id, user.email, rows, lowerPaid === true);
  } catch (e) {
    console.error('Import interrompu :', (e as Error).message);
    return { error: "L'import n'a pas abouti : aucune facture n'a été enregistrée. Réessayez ; si le problème continue, écrivez-nous." };
  }
  revalidatePath('/');
  return { ...counts, errors: rows.filter((r) => !r.ok).map((r) => r.error ?? '') };
}
