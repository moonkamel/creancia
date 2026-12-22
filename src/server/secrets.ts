import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

function key(): Buffer {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET manquant : impossible de chiffrer un accès.');
  return Buffer.from(hkdfSync('sha256', s, '', 'creancia:acces-tiers:v1', 32));
}

/**
 * Chiffre un accès confié par une entreprise (jeton, clé d'API). `context` (entreprise et usage) est scellé avec :
 * la valeur copiée sur une autre entreprise est illisible.
 */
export function encryptSecret(value: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(value, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), body].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

/** Lève une erreur si la valeur a été modifiée, ou si AUTH_SECRET a changé depuis. */
export function decryptSecret(sealed: string, context: string): string {
  const [version, iv, tag, body] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || body === undefined) throw new Error('Accès illisible.');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'), { authTagLength: 16 })
    .setAAD(Buffer.from(context))
    .setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
}
