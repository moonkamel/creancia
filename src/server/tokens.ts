import { createHmac, timingSafeEqual } from 'node:crypto';

const VALIDITY_MS = 7 * 24 * 60 * 60 * 1000;

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET manquant : impossible de signer les liens.');
  return s;
}

const sign = (payload: string) => createHmac('sha256', secret()).update(`lien-message:${payload}`).digest('base64url');

/** Lien d'action en un geste, limité à un message et à 7 jours. */
export function signToken(messageId: string, now: Date = new Date()): string {
  const payload = Buffer.from(JSON.stringify({ m: messageId, exp: now.getTime() + VALIDITY_MS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function verifyToken(token: string, now: Date = new Date()): { messageId: string } | { error: 'INVALIDE' | 'EXPIRE' } {
  const parts = token.split('.');
  if (parts.length !== 2) return { error: 'INVALIDE' };
  const [payload, sig] = parts;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { error: 'INVALIDE' };
  let data: { m?: unknown; exp?: unknown };
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { error: 'INVALIDE' };
  }
  if (typeof data.m !== 'string' || typeof data.exp !== 'number') return { error: 'INVALIDE' };
  if (now.getTime() > data.exp) return { error: 'EXPIRE' };
  return { messageId: data.m };
}

export function messageLink(messageId: string): string {
  const base = (process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  return `${base}/v/${signToken(messageId)}`;
}
