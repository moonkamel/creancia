import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const ALLOWED: Record<string, string[]> = {
  '.pdf': ['application/pdf'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.eml': ['message/rfc822', 'application/octet-stream', ''],
};

function safeName(name: string): string {
  const base = path.basename(name.replace(/\\/g, '/'));
  return base.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]/g, '_').slice(-120) || 'piece';
}

/**
 * Dossier d'une entreprise, en chemin absolu : les chemins enregistrés en base restent valables
 * quel que soit le dossier depuis lequel l'application est lancée.
 */
export function orgDir(orgId: string, ...sub: string[]): string {
  if (!/^[A-Za-z0-9_-]+$/.test(orgId)) throw new Error('Identifiant d’entreprise invalide.');
  return path.resolve(process.env.UPLOAD_DIR ?? './uploads', orgId, ...sub);
}

/** Premiers octets attendus pour chaque extension (le type annoncé par le navigateur ne suffit pas). */
const SIGNATURES: Record<string, number[][]> = {
  '.pdf': [[0x25, 0x50, 0x44, 0x46, 0x2d]], // %PDF-
  '.png': [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  '.jpg': [[0xff, 0xd8, 0xff]],
  '.jpeg': [[0xff, 0xd8, 0xff]],
};

export function contentMatches(ext: string, head: Uint8Array): boolean {
  const expected = SIGNATURES[ext];
  // Un e-mail (.eml) est du texte : aucun octet nul au début.
  if (!expected) return !head.includes(0);
  return expected.some((sig) => sig.every((b, i) => head[i] === b));
}

/** Range des octets déjà contrôlés dans UPLOAD_DIR/<orgId>/. */
export async function saveBytes(orgId: string, originalName: string, bytes: Uint8Array): Promise<{ path: string; originalName: string }> {
  const dir = orgDir(orgId);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, `${randomUUID()}-${safeName(originalName)}`);
  await writeFile(target, bytes);
  return { path: target, originalName };
}

/** Enregistre une pièce justificative dans UPLOAD_DIR/<orgId>/. */
export async function saveUpload(orgId: string, file: File): Promise<{ path: string; originalName: string }> {
  const ext = path.extname(file.name).toLowerCase();
  const allowedTypes = ALLOWED[ext];
  if (!allowedTypes || !allowedTypes.includes(file.type)) {
    throw new Error('Type de fichier non accepté : PDF, PNG, JPEG ou e-mail (.eml) uniquement.');
  }
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('Fichier trop volumineux : 10 Mo au maximum.');
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!contentMatches(ext, bytes.subarray(0, 1024))) {
    throw new Error(`Le contenu de « ${file.name} » ne correspond pas à son extension : vérifiez le fichier.`);
  }
  return saveBytes(orgId, file.name, bytes);
}
