import { timingSafeEqual } from 'node:crypto';

/** Compare l'en-tête « Authorization » au jeton attendu, sans fuite de temps. */
export function sameToken(header: string, token: string): boolean {
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
