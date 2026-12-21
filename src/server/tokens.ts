import { createHmac, timingSafeEqual } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Liens d'action du dirigeant : un message, 7 jours. */
const MESSAGE_VALIDITY_MS = 7 * DAY_MS;
/** Liens de l'espace débiteur : une facture, 60 jours. */
const DEBTOR_VALIDITY_MS = 60 * DAY_MS;
/** Liens du commissaire de justice : une procédure, 30 jours. */
const DOSSIER_VALIDITY_MS = 30 * DAY_MS;

type Purpose = 'lien-message' | 'espace-debiteur' | 'dossier-commissaire';
type Verified = { id: string } | { error: 'INVALIDE' | 'EXPIRE' };

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET manquant : impossible de signer les liens.');
  return s;
}

const sign = (purpose: Purpose, payload: string) => createHmac('sha256', secret()).update(`${purpose}:${payload}`).digest('base64url');

function signFor(purpose: Purpose, id: string, validityMs: number, now: Date): string {
  const payload = Buffer.from(JSON.stringify({ m: id, exp: now.getTime() + validityMs })).toString('base64url');
  return `${payload}.${sign(purpose, payload)}`;
}

function verifyFor(purpose: Purpose, token: string, now: Date): Verified {
  const parts = token.split('.');
  if (parts.length !== 2) return { error: 'INVALIDE' };
  const [payload, sig] = parts;
  const expected = Buffer.from(sign(purpose, payload));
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
  return { id: data.m };
}

const baseUrl = () => (process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');

/** Lien d'action en un geste, limité à un message et à 7 jours. */
export function signToken(messageId: string, now: Date = new Date()): string {
  return signFor('lien-message', messageId, MESSAGE_VALIDITY_MS, now);
}

export function verifyToken(token: string, now: Date = new Date()): { messageId: string } | { error: 'INVALIDE' | 'EXPIRE' } {
  const r = verifyFor('lien-message', token, now);
  return 'id' in r ? { messageId: r.id } : r;
}

export function messageLink(messageId: string): string {
  return `${baseUrl()}/v/${signToken(messageId)}`;
}

/** Lien de l'espace débiteur, limité à une facture et à 60 jours. */
export function signDebtorToken(invoiceId: string, now: Date = new Date()): string {
  return signFor('espace-debiteur', invoiceId, DEBTOR_VALIDITY_MS, now);
}

export function verifyDebtorToken(token: string, now: Date = new Date()): { invoiceId: string } | { error: 'INVALIDE' | 'EXPIRE' } {
  const r = verifyFor('espace-debiteur', token, now);
  return 'id' in r ? { invoiceId: r.id } : r;
}

export function debtorLink(invoiceId: string, now: Date = new Date()): string {
  return `${baseUrl()}/d/${signDebtorToken(invoiceId, now)}`;
}

/** Lien de téléchargement du dossier pour le commissaire de justice, limité à une procédure et à 30 jours. */
export function signDossierToken(procedureId: string, now: Date = new Date()): string {
  return signFor('dossier-commissaire', procedureId, DOSSIER_VALIDITY_MS, now);
}

export function verifyDossierToken(token: string, now: Date = new Date()): { procedureId: string } | { error: 'INVALIDE' | 'EXPIRE' } {
  const r = verifyFor('dossier-commissaire', token, now);
  return 'id' in r ? { procedureId: r.id } : r;
}

export function dossierLink(procedureId: string, now: Date = new Date()): string {
  return `${baseUrl()}/k/${signDossierToken(procedureId, now)}`;
}
