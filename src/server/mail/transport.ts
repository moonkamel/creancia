import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export interface OutgoingMail {
  to: string;
  fromName: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailTransport {
  send(m: OutgoingMail): Promise<{ id: string }>;
}

/** Développement et tests : chaque message devient un fichier JSON. */
export function fileTransport(dir: string): MailTransport {
  return {
    async send(m) {
      const id = randomUUID();
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${Date.now()}-${id}.json`), JSON.stringify(m, null, 2));
      if (process.env.NODE_ENV === 'development') console.info(`[mail] ${m.subject} → ${m.to}\n${m.text}`);
      return { id };
    },
  };
}

export function brevoTransport(apiKey: string, fromEmail: string, fetchImpl: typeof fetch = fetch): MailTransport {
  return {
    async send(m) {
      const res = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: m.fromName, email: fromEmail },
          to: [{ email: m.to }],
          ...(m.replyTo ? { replyTo: { email: m.replyTo } } : {}),
          subject: m.subject,
          textContent: m.text,
          htmlContent: m.html,
        }),
      });
      if (!res.ok) throw new Error(`Brevo a refusé l'envoi (HTTP ${res.status})`);
      const data = (await res.json()) as { messageId?: string };
      return { id: data.messageId ?? '' };
    },
  };
}

export function getTransport(): MailTransport {
  if (process.env.MAIL_TRANSPORT === 'brevo') {
    const key = process.env.BREVO_API_KEY?.trim();
    if (!key) throw new Error('MAIL_TRANSPORT=brevo exige BREVO_API_KEY.');
    return brevoTransport(key, process.env.MAIL_FROM || 'relances@creancia.fr');
  }
  if (process.env.NODE_ENV === 'production' && process.env.CREANCIA_ALLOW_FILE_MAILER !== '1') {
    // Les messages contiennent des liens de connexion : jamais en clair sur disque ou dans les journaux en production.
    throw new Error("Aucun transport d'e-mail configuré pour la production.");
  }
  return fileTransport(path.join(process.env.UPLOAD_DIR ?? './uploads', 'mails'));
}
