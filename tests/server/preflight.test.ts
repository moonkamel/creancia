import { describe, expect, it } from 'vitest';
import { checkSetup, type SetupFacts } from '@/server/preflight';

const now = new Date('2026-12-22T10:00:00Z');
const facts: SetupFacts = {
  now, today: '2026-11-22', rates: [{ start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 2.75 }],
  activeBailiffs: 1, workerSeenAt: new Date('2026-12-22T09:58:00Z'), uploadsWritable: true,
};
const env = {
  AUTH_SECRET: 'x'.repeat(44), AUTH_URL: 'https://app.exemple.fr', MAIL_TRANSPORT: 'brevo', BREVO_API_KEY: 'k', MAIL_FROM: 'relances@exemple.fr',
  BREVO_WEBHOOK_TOKEN: 't'.repeat(32), ANTHROPIC_API_KEY: 'k', INSEE_API_KEY: 'k', UPLOAD_DIR: '/var/creancia', INBOUND_DOMAIN: 'factures.exemple.fr',
  STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x',
};
const problems = (e: Record<string, string | undefined> = {}, f: Partial<SetupFacts> = {}) =>
  checkSetup({ ...env, ...e }, { ...facts, ...f }).filter((c) => c.level !== 'OK').map((c) => `${c.level} ${c.text}`).join('\n');

describe('contrôle avant mise en service', () => {
  it('installation complète : rien à signaler', () => {
    expect(problems()).toBe('');
  });
  it('banque et SMS configurés : rien à signaler', () => {
    expect(problems({ BRIDGE_CLIENT_ID: 'x', BRIDGE_CLIENT_SECRET: 'y', SMS_TRANSPORT: 'brevo' })).toBe('');
  });
  it.each([
    ['secret d’exemple', { AUTH_SECRET: 'à-générer-avec-openssl-rand-base64-32' }, /BLOQUANT AUTH_SECRET/],
    ['adresse locale', { AUTH_URL: 'http://localhost:3000' }, /BLOQUANT AUTH_URL/],
    ['e-mails écrits sur disque', { MAIL_TRANSPORT: 'file' }, /BLOQUANT MAIL_TRANSPORT/],
    ['jeton Brevo absent', { BREVO_WEBHOOK_TOKEN: '' }, /BLOQUANT BREVO_WEBHOOK_TOKEN/],
    ['BODACC coupé', { CREANCIA_BODACC: 'off' }, /BLOQUANT CREANCIA_BODACC/],
    ['réception sur le domaine d’envoi', { INBOUND_DOMAIN: 'exemple.fr' }, /BLOQUANT INBOUND_DOMAIN/],
    ['Stripe à moitié configuré', { STRIPE_WEBHOOK_SECRET: '' }, /BLOQUANT STRIPE_WEBHOOK_SECRET/],
    ['Stripe en mode test', { STRIPE_SECRET_KEY: 'sk_test_x' }, /ATTENTION STRIPE_SECRET_KEY/],
    ['banque à moitié configurée', { BRIDGE_CLIENT_ID: 'x' }, /BLOQUANT BRIDGE_CLIENT_ID/],
    ['SMS écrits sur disque', { SMS_TRANSPORT: 'file' }, /BLOQUANT SMS_TRANSPORT/],
    ['sans IA', { ANTHROPIC_API_KEY: '' }, /ATTENTION ANTHROPIC_API_KEY/],
  ])('%s', (_n, e, expected) => {
    expect(problems(e)).toMatch(expected);
  });
  it('planificateur arrêté, taux manquants, aucun commissaire, dossier non inscriptible', () => {
    const p = problems({}, { workerSeenAt: new Date('2026-12-22T09:00:00Z'), rates: [], activeBailiffs: 0, uploadsWritable: false });
    expect(p).toMatch(/BLOQUANT Planificateur/);
    expect(p).toMatch(/BLOQUANT Taux/);
    expect(p).toMatch(/ATTENTION Aucun commissaire/);
    expect(p).toMatch(/BLOQUANT UPLOAD_DIR/);
  });
  it('n’affiche jamais la valeur d’un secret', () => {
    const all = checkSetup({ ...env, AUTH_SECRET: 'court-secret', STRIPE_SECRET_KEY: 'sk_test_confidentiel' }, facts).map((c) => c.text).join('\n');
    expect(all).not.toMatch(/court-secret|confidentiel/);
  });
});
