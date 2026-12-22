'use client';

import Link from 'next/link';
import { useState } from 'react';
import { FileDrop } from '@/components/FileDrop';
import { uploadInvoiceAction, type UploadResult } from '../factures/a-verifier/actions';

const MAX_FILES = 20;
const MAX_BYTES = 10 * 1024 * 1024;

interface Line {
  name: string;
  text: string;
  failed?: boolean;
  ready?: boolean;
}

function describe(r: UploadResult): Omit<Line, 'name'> {
  if ('error' in r) return { text: r.error, failed: true };
  if (r.outcome === 'DEJA_ENREGISTREE') return { text: 'Cette facture est déjà enregistrée.' };
  if (r.outcome === 'DEJA_RECUE') return { text: 'Déjà reçue, elle attend votre vérification.', ready: true };
  return { text: 'Prête à vérifier.', ready: true };
}

async function send(orgId: string, file: File): Promise<Omit<Line, 'name'>> {
  if (file.size > MAX_BYTES) return { text: 'Fichier trop volumineux : 10 Mo au maximum.', failed: true };
  const form = new FormData();
  form.set('entreprise', orgId);
  form.set('fichier', file);
  try {
    return describe(await uploadInvoiceAction(form));
  } catch {
    return { text: "L'envoi a échoué. Vérifiez votre connexion, puis réessayez.", failed: true };
  }
}

export function PdfDrop({ orgId }: { orgId: string }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function onFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const all = [...(input.files ?? [])];
    if (!all.length) return;
    const files = all.slice(0, MAX_FILES);
    setNotice(all.length > MAX_FILES ? `Seuls les ${MAX_FILES} premiers fichiers ont été pris : déposez les autres ensuite.` : null);
    setLines(files.map((f) => ({ name: f.name, text: 'En attente…' })));
    setBusy(true);
    // Un à un : chaque fichier a sa propre ligne d'état, et un échec n'arrête pas les suivants.
    for (const [i, file] of files.entries()) {
      setLines((l) => l.map((x, j) => (j === i ? { ...x, text: 'Lecture en cours…' } : x)));
      const result = await send(orgId, file);
      setLines((l) => l.map((x, j) => (j === i ? { name: x.name, ...result } : x)));
    }
    setBusy(false);
    input.value = '';
  }

  return (
    <div className="stack">
      <FileDrop label="Factures en PDF ou en photo" hint="Touchez pour choisir, ou glissez-les ici. 20 fichiers au plus." multiple accept="application/pdf,image/png,image/jpeg" onChange={onFiles} disabled={busy} />
      {notice && <p className="callout">{notice}</p>}
      {lines.length > 0 && (
        <ul className="pieces" aria-live="polite">
          {lines.map((l, i) => (
            <li key={i} className="break-anywhere">
              <span>{l.name} : <span className={l.failed ? 'error' : 'muted'}>{l.text}</span></span>
            </li>
          ))}
        </ul>
      )}
      {!busy && lines.some((l) => l.ready) && (
        <p><Link className="button" href="/factures/a-verifier">Vérifier les factures</Link></p>
      )}
    </div>
  );
}
