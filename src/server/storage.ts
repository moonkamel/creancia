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

/** Enregistre une pièce justificative dans UPLOAD_DIR/<orgId>/. */
export async function saveUpload(orgId: string, file: File): Promise<{ path: string; originalName: string }> {
  const ext = path.extname(file.name).toLowerCase();
  const allowedTypes = ALLOWED[ext];
  if (!allowedTypes || !allowedTypes.includes(file.type)) {
    throw new Error('Type de fichier non accepté : PDF, PNG, JPEG ou e-mail (.eml) uniquement.');
  }
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('Fichier trop volumineux : 10 Mo au maximum.');
  if (!/^[A-Za-z0-9_-]+$/.test(orgId)) throw new Error('Identifiant d’entreprise invalide.');

  const dir = path.join(process.env.UPLOAD_DIR ?? './uploads', orgId);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, `${randomUUID()}-${safeName(file.name)}`);
  await writeFile(target, Buffer.from(await file.arrayBuffer()));
  return { path: target, originalName: file.name };
}
