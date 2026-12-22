import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** Dernier e-mail capturé par le transport de test (UPLOAD_DIR/mails). */
export function lastMail(): { to: string; subject: string; text: string } {
  const dir = path.join(process.env.UPLOAD_DIR ?? './uploads/test', 'mails');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort((a, b) => statSync(path.join(dir, a)).mtimeMs - statSync(path.join(dir, b)).mtimeMs);
  return JSON.parse(readFileSync(path.join(dir, files[files.length - 1]), 'utf8'));
}

export function magicLink(text: string): string {
  const m = /(https?:\/\/\S+)/.exec(text);
  if (!m) throw new Error('Aucun lien dans le message');
  return m[1];
}

/** Tous les e-mails capturés pour un destinataire, du plus ancien au plus récent. */
export function mailsTo(email: string): { to: string; subject: string; text: string }[] {
  const dir = path.join(process.env.UPLOAD_DIR ?? './uploads/test', 'mails');
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return files
    .sort((a, b) => statSync(path.join(dir, a)).mtimeMs - statSync(path.join(dir, b)).mtimeMs)
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')))
    .filter((m) => m.to === email);
}
