'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { FileDrop } from '@/components/FileDrop';
import { formatEuros } from '@/domain/compose';
import { decodeCsvBytes } from '@/server/import/decode';
import { sheetsToCsv } from '@/server/import/excel';
import { FIELD_LABELS, REQUIRED_FIELDS, type CsvField } from '@/server/import/fields';
import { previewCsv, runImport, type Preview } from './actions';

const FIELDS = Object.keys(FIELD_LABELS) as CsvField[];

const MAX_FILE_BYTES = 5 * 1024 * 1024;

type Summary = Exclude<Awaited<ReturnType<typeof runImport>>, { error: string }>;

function plural(n: number, one: string, many: string) {
  return `${n} ${n > 1 ? many : one}`;
}

/** Contenu CSV du fichier choisi, qu'il soit CSV ou Excel. */
async function fileToCsv(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xls')) {
    throw new Error("Ce fichier est à l'ancien format Excel (.xls) : enregistrez-le au format .xlsx, puis réessayez.");
  }
  if (!name.endsWith('.xlsx')) return decodeCsvBytes(await file.arrayBuffer());
  if (file.size > MAX_FILE_BYTES) throw new Error('Fichier trop volumineux (5 Mo au maximum).');
  try {
    const { default: readXlsx } = await import('read-excel-file/browser');
    return sheetsToCsv((await readXlsx(file)) as Array<{ sheet: string; data: unknown[][] }>);
  } catch {
    throw new Error("Ce fichier Excel n'a pas pu être lu.");
  }
}

export function Importer({ orgId }: { orgId: string }) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<CsvField, number>>>({});
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSummary(null);
    setPreview(null);
    let content: string;
    try {
      content = await fileToCsv(file);
    } catch (err) {
      return setError((err as Error).message);
    }
    setText(content);
    startTransition(async () => {
      const res = await previewCsv(content);
      if ('error' in res) return setError(res.error);
      setPreview(res);
      setMapping(res.mapping);
    });
  }

  function onImport(lowerPaid = false) {
    setError(null);
    startTransition(async () => {
      const res = await runImport(orgId, text, mapping as Record<CsvField, number | undefined>, lowerPaid);
      if ('error' in res) return setError(res.error);
      setSummary(res);
    });
  }

  const missing = REQUIRED_FIELDS.filter((f) => mapping[f] === undefined);

  return (
    <div className="stack">
      <FileDrop label="Fichier Excel ou CSV" accept=".csv,text/csv,.xls,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onFile} />
      {error && <p role="alert" className="error">{error}</p>}

      {preview && !summary && (
        <>
          <h2>Correspondance des colonnes</h2>
          <div className="grid-2">
            {FIELDS.map((f) => (
              <label key={f} className="stack-tight">
                {FIELD_LABELS[f]}
                {REQUIRED_FIELDS.includes(f) ? ' *' : ''}
                <select
                  value={mapping[f] ?? ''}
                  onChange={(e) =>
                    setMapping({ ...mapping, [f]: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                >
                  <option value="">— Aucune —</option>
                  {preview.headers.map((h, i) => (
                    <option key={i} value={i}>{h}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <h2>Aperçu ({plural(preview.total, 'ligne', 'lignes')})</h2>
          <div className="table-scroll">
            <table>
              <thead><tr>{preview.headers.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
              <tbody>
                {preview.sample.map((r, i) => (
                  <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {mapping.dueDate === undefined && (
            <p className="callout">
              Aucune colonne d'échéance : l'échéance sera calculée à partir de la date de facture et de votre délai de paiement habituel.
            </p>
          )}
          {missing.length > 0 && (
            <p className="error">Colonnes obligatoires à associer : {missing.map((f) => FIELD_LABELS[f]).join(', ')}.</p>
          )}
          <button type="button" onClick={() => onImport()} disabled={pending || missing.length > 0} aria-busy={pending}>
            Importer
          </button>
        </>
      )}

      {summary && (
        <div role="status" className="stack">
          <p className="notice">
            {plural(summary.created, 'facture ajoutée', 'factures ajoutées')},{' '}
            {plural(summary.updated, 'mise à jour', 'mises à jour')},{' '}
            {plural(summary.rejected, 'ligne ignorée', 'lignes ignorées')}.
          </p>
          {summary.errors.length > 0 && (
            <ul>{summary.errors.map((e) => <li key={e}>{e}</li>)}</ul>
          )}
          {summary.keptPaid.length > 0 && (
            <div className="callout stack">
              <p>
                Votre fichier annonce moins de paiements que Créancia pour {plural(summary.keptPaid.length, 'facture', 'factures')}. Rien n&apos;a été effacé.
              </p>
              <ul>
                {summary.keptPaid.map((k) => (
                  <li key={k.number}>Facture {k.number} : {formatEuros(k.recorded)} enregistrés, {formatEuros(k.file)} dans le fichier</li>
                ))}
              </ul>
              <p className="muted">Si le fichier a raison, ces factures redeviendront dues et les relances pourront reprendre.</p>
              <button type="button" className="secondary" onClick={() => onImport(true)} disabled={pending}>
                Appliquer les montants du fichier
              </button>
            </div>
          )}
          <div><Link className="button" href="/">Voir le tableau de bord</Link></div>
        </div>
      )}
    </div>
  );
}
