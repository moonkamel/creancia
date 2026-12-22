import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UncertainSendError, brevoTransport, fileTransport, getTransport, type OutgoingMail } from '@/server/mail/transport';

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

  it('abandonne un appel à Brevo resté sans réponse', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    await expect(brevoTransport('k', 'relances@creancia.fr', fetchImpl as unknown as typeof fetch, 50).send(mail)).rejects.toThrow(/Brevo/);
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

describe('pièces jointes', () => {
  const withPdf: OutgoingMail = { ...mail, attachments: [{ name: 'fiche.pdf', content: Buffer.from('%PDF-1.7') }] };

  it('Brevo reçoit la pièce en base64', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ messageId: '<x>' }), { status: 201 }));
    await brevoTransport('k', 'relances@creancia.fr', fetchImpl).send(withPdf);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).attachment).toEqual([{ name: 'fiche.pdf', content: Buffer.from('%PDF-1.7').toString('base64') }]);
  });

  it('sans pièce jointe, pas de champ attachment', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ messageId: '<x>' }), { status: 201 }));
    await brevoTransport('k', 'relances@creancia.fr', fetchImpl).send(mail);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).not.toHaveProperty('attachment');
  });

  it('le transport fichier garde le nom et la taille, pas le contenu', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mails-'));
    await fileTransport(dir).send(withPdf);
    const saved = JSON.parse(readFileSync(path.join(dir, readdirSync(dir)[0]), 'utf8'));
    expect(saved.attachments).toEqual([{ name: 'fiche.pdf', size: 8 }]);
  });
});

describe('issue incertaine d’un envoi', () => {
  const failing = (cause: { code: string }) => vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { cause }); }) as unknown as typeof fetch;

  it('délai dépassé ou connexion coupée : incertain ; connexion jamais établie : échec certain', async () => {
    const silent = ((_u: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    await expect(brevoTransport('k', 'a@b.fr', silent, 50).send(mail)).rejects.toBeInstanceOf(UncertainSendError);
    await expect(brevoTransport('k', 'a@b.fr', failing({ code: 'ECONNRESET' })).send(mail)).rejects.toBeInstanceOf(UncertainSendError);
    await expect(brevoTransport('k', 'a@b.fr', failing({ code: 'ECONNREFUSED' })).send(mail)).rejects.not.toBeInstanceOf(UncertainSendError);
  });

  it.each([502, 504])('HTTP %i (passerelle) : incertain', async (status) => {
    const fetchImpl = vi.fn(async () => new Response('', { status }));
    await expect(brevoTransport('k', 'a@b.fr', fetchImpl).send(mail)).rejects.toBeInstanceOf(UncertainSendError);
  });

  it('accepté par Brevo mais réponse illisible : compté comme envoyé', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>', { status: 201 }));
    expect(await brevoTransport('k', 'a@b.fr', fetchImpl).send(mail)).toEqual({ id: '' });
  });
});
