import { describe, expect, it } from 'vitest';
import { debtorLink, signDebtorToken, signToken, verifyDebtorToken, verifyToken } from '@/server/tokens';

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

describe('liens de l’espace débiteur', () => {
  it('aller-retour', () => {
    expect(verifyDebtorToken(signDebtorToken('inv_1', now), now)).toEqual({ invoiceId: 'inv_1' });
  });
  it('un lien débiteur ne vaut pas lien dirigeant, et inversement', () => {
    expect(verifyToken(signDebtorToken('inv_1', now), now)).toEqual({ error: 'INVALIDE' });
    expect(verifyDebtorToken(signToken('msg_1', now), now)).toEqual({ error: 'INVALIDE' });
  });
  it('valable 60 jours', () => {
    const t = signDebtorToken('inv_1', now);
    expect(verifyDebtorToken(t, new Date(now.getTime() + 59 * 86400000))).toEqual({ invoiceId: 'inv_1' });
    expect(verifyDebtorToken(t, new Date(now.getTime() + 61 * 86400000))).toEqual({ error: 'EXPIRE' });
  });
  it('falsifié', () => {
    const [, sig] = signDebtorToken('inv_1', now).split('.');
    const forged = Buffer.from(JSON.stringify({ m: 'inv_2', exp: now.getTime() + 1e9 })).toString('base64url');
    expect(verifyDebtorToken(`${forged}.${sig}`, now)).toEqual({ error: 'INVALIDE' });
  });
  it('debtorLink pointe vers /d/', () => {
    expect(debtorLink('inv_1')).toMatch(/\/d\/[^/]+\.[^/]+$/);
  });
});
