/**
 * Mesure la lecture automatique sur de vraies factures : `npm run mesurer-lecture -- <dossier>`.
 * Le dossier contient les fichiers et `attendu.csv` (fichier;numero;client;emission;echeance;montant).
 * Les documents sont envoyés à l'IA : n'y mettre que des factures dont le propriétaire a donné son accord.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defaultReader } from '../src/server/ai/invoice-reader';
import { decodeCsvBytes } from '../src/server/import/decode';
import { readBytes } from '../src/server/invoices/drafts';
import { compareReading, parseExpected } from '../src/server/invoices/measure';

const TYPES: Record<string, 'application/pdf' | 'image/png' | 'image/jpeg'> = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
};
const dir = process.argv[2];
const reader = defaultReader();
if (!dir || !reader) {
  console.error(dir ? 'ANTHROPIC_API_KEY manquante.' : 'Usage : npm run mesurer-lecture -- <dossier>');
  process.exit(2);
}
const expected = parseExpected(decodeCsvBytes(readFileSync(path.join(dir, 'attendu.csv'))));
let perfect = 0;
let silentFiles = 0;
for (const e of expected) {
  try {
    const mimeType = TYPES[path.extname(e.file).toLowerCase()];
    if (!mimeType) throw new Error('format non pris en charge');
    const { read, readBy, readError } = await readBytes(new Uint8Array(readFileSync(path.join(dir, e.file))), mimeType, reader, true);
    const { wrong, silent } = compareReading(read, e);
    if (!wrong.length) perfect++;
    if (silent.length) silentFiles++;
    const result = wrong.length ? `à corriger : ${wrong.join(', ')}${silent.length ? ` — SANS AVERTISSEMENT : ${silent.join(', ')}` : ''}` : 'juste';
    console.log(`${e.file} (${readBy ?? 'non lu'}) : ${readError ?? result}`);
  } catch (err) {
    console.log(`${e.file} : échec, ${(err as Error).message}`);
  }
}
console.log(`\n${perfect}/${expected.length} factures entièrement justes ; ${silentFiles} avec une erreur que rien ne signale.`);
process.exit(0);
