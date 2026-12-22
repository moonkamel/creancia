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
  attachments?: Array<{ name: string; content: Buffer }>;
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
      // Pièces jointes : noms et tailles seulement.
      const record = { ...m, attachments: m.attachments?.map((a) => ({ name: a.name, size: a.content.length })) };
      writeFileSync(path.join(dir, `${Date.now()}-${id}.json`), JSON.stringify(record, null, 2));
      if (process.env.NODE_ENV === 'development') console.info(`[mail] ${m.subject} → ${m.to}\n${m.text}`);
      return { id };
    },
  };
}

/** Au-delà, l'appel à Brevo est abandonné. Nettement plus court que le verrou de facture qui l'entoure. */
export const BREVO_TIMEOUT_MS = 10_000;

/** L'e-mail est peut-être parti : ne jamais renvoyer tout seul. */
export class UncertainSendError extends Error {
  override name = 'UncertainSendError';
}

/** Connexion jamais établie : l'e-mail n'est certainement pas parti. */
const NEVER_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

function sendFailure(e: Error): Error {
  if (e.name === 'TimeoutError') return new UncertainSendError("Brevo n'a pas répondu à temps");
  const message = `Brevo injoignable : ${e.message}`;
  return NEVER_CONNECTED.has((e.cause as { code?: string } | undefined)?.code ?? '') ? new Error(message) : new UncertainSendError(message);
}

export function brevoTransport(apiKey: string, fromEmail: string, fetchImpl: typeof fetch = fetch, timeoutMs = BREVO_TIMEOUT_MS): MailTransport {
  return {
    async send(m) {
      const res = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: m.fromName, email: fromEmail },
          to: [{ email: m.to }],
          ...(m.replyTo ? { replyTo: { email: m.replyTo } } : {}),
          subject: m.subject,
          textContent: m.text,
          htmlContent: m.html,
          ...(m.attachments?.length
            ? { attachment: m.attachments.map((a) => ({ name: a.name, content: a.content.toString('base64') })) }
            : {}),
        }),
      }).catch((e: Error) => {
        throw sendFailure(e);
      });
      if (res.status === 502 || res.status === 504) throw new UncertainSendError(`Brevo n'a pas confirmé l'envoi (HTTP ${res.status})`);
      if (!res.ok) throw new Error(`Brevo a refusé l'envoi (HTTP ${res.status})`);
      // Accepté : une réponse illisible ne doit pas faire passer l'envoi pour un échec.
      const data = (await res.json().catch(() => null)) as { messageId?: string } | null;
      return { id: data?.messageId ?? '' };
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
  return fileTransport(path.resolve(process.env.UPLOAD_DIR ?? './uploads', 'mails'));
}
