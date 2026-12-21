import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { brevoTransport, fileTransport, getTransport, type OutgoingMail } from '@/server/mail/transport';

const mail: OutgoingMail = {
  to: 'compta@dupont.fr', fromName: 'Atelier Vert (via Créancia)', replyTo: 'marie@atelier.fr',
  subject: 'Relance : facture F-1001', text: 'Bonjour', html: '<p>Bonjour</p>',
};

describe('brevoTransport', () => {
  it('appelle Brevo avec la clé, l’expéditeur et l’adresse de réponse', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ messageId: '<abc@brevo>' }), { status: 201 }));
    const r = await brevoTransport('clé-test', 'relances@creancia.fr', fetchImpl).send(mail);
    expect(r.id).toBe('<abc@brevo>');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((init.headers as Record<string, string>)['api-key']).toBe('clé-test');
    const body = JSON.parse(String(init.body));
    expect(body.sender).toEqual({ name: 'Atelier Vert (via Créancia)', email: 'relances@creancia.fr' });
    expect(body.to).toEqual([{ email: 'compta@dupont.fr' }]);
    expect(body.replyTo).toEqual({ email: 'marie@atelier.fr' });
    expect(body.textContent).toBe('Bonjour');
  });

  it('lève une erreur si Brevo refuse', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"code":"unauthorized"}', { status: 401 }));
    await expect(brevoTransport('k', 'relances@creancia.fr', fetchImpl).send(mail)).rejects.toThrow(/401/);
  });
});

describe('fileTransport', () => {
  it('écrit un JSON relisible', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mails-'));
    const r = await fileTransport(dir).send(mail);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const saved = JSON.parse(readFileSync(path.join(dir, files[0]), 'utf8'));
    expect(saved).toMatchObject({ to: 'compta@dupont.fr', subject: 'Relance : facture F-1001', replyTo: 'marie@atelier.fr' });
    expect(files[0]).toContain(r.id);
  });
});

describe('getTransport', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('Brevo sans clé : erreur', () => {
    vi.stubEnv('MAIL_TRANSPORT', 'brevo');
    vi.stubEnv('BREVO_API_KEY', '');
    expect(() => getTransport()).toThrow(/BREVO_API_KEY/);
  });
});
