import { describe, expect, it } from 'vitest';
import { signToken, verifyToken } from '@/server/tokens';

const now = new Date('2026-11-15T10:00:00Z');

describe('liens signés', () => {
  it('aller-retour', () => {
    expect(verifyToken(signToken('msg_1', now), now)).toEqual({ messageId: 'msg_1' });
  });
  it('signature modifiée', () => {
    const t = signToken('msg_1', now);
    const last = t.at(-1) === 'A' ? 'B' : 'A';
    expect(verifyToken(t.slice(0, -1) + last, now)).toEqual({ error: 'INVALIDE' });
  });
  it('charge utile modifiée', () => {
    const [, sig] = signToken('msg_1', now).split('.');
    const forged = Buffer.from(JSON.stringify({ m: 'msg_2', exp: now.getTime() + 1e9 })).toString('base64url');
    expect(verifyToken(`${forged}.${sig}`, now)).toEqual({ error: 'INVALIDE' });
  });
  it('expiré au bout de 8 jours', () => {
    const later = new Date(now.getTime() + 8 * 86400000);
    expect(verifyToken(signToken('msg_1', now), later)).toEqual({ error: 'EXPIRE' });
  });
  it('n’importe quoi', () => {
    expect(verifyToken('n-importe-quoi', now)).toEqual({ error: 'INVALIDE' });
    expect(verifyToken('a.b.c', now)).toEqual({ error: 'INVALIDE' });
  });
});
