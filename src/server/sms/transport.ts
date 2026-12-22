import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BREVO_TIMEOUT_MS, UncertainSendError } from '@/server/mail/transport';

export interface OutgoingSms {
  to: string;
  sender: string;
  text: string;
}

export interface SmsTransport {
  send(m: OutgoingSms): Promise<{ id: string }>;
}

export function brevoSms(apiKey: string, fetchImpl: typeof fetch = fetch): SmsTransport {
  return {
    async send(m) {
      let res: Response;
      try {
        res = await fetchImpl('https://api.brevo.com/v3/transactionalSMS/send', {
          method: 'POST',
          signal: AbortSignal.timeout(BREVO_TIMEOUT_MS),
          headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ sender: m.sender, recipient: m.to.replace('+', ''), content: m.text, type: 'transactional' }),
        });
      } catch (e) {
        throw new UncertainSendError(`Brevo injoignable : ${(e as Error).message}`);
      }
      if (res.status >= 500) throw new UncertainSendError(`Brevo n'a pas confirmé l'envoi (HTTP ${res.status})`);
      if (!res.ok) {
        const code = ((await res.json().catch(() => null)) as { code?: string } | null)?.code;
        throw new Error(code === 'not_enough_credits' ? 'Crédit SMS épuisé chez Brevo' : `Brevo a refusé le SMS (HTTP ${res.status})`);
      }
      const data = (await res.json().catch(() => null)) as { messageId?: number | string } | null;
      return { id: String(data?.messageId ?? '') };
    },
  };
}

/** Développement et tests : chaque SMS devient un fichier JSON. */
export function fileSms(dir: string): SmsTransport {
  return {
    async send(m) {
      const id = randomUUID();
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${Date.now()}-${id}.json`), JSON.stringify(m, null, 2));
      return { id };
    },
  };
}

/** Envoi de SMS du serveur, ou null s'il n'est pas ouvert (SMS_TRANSPORT vide). */
export function getSmsTransport(): SmsTransport | null {
  const kind = process.env.SMS_TRANSPORT?.trim();
  const key = process.env.BREVO_API_KEY?.trim();
  if (kind === 'brevo' && key) return brevoSms(key);
  if (kind === 'file' && (process.env.NODE_ENV !== 'production' || process.env.CREANCIA_ALLOW_FILE_MAILER === '1')) {
    return fileSms(path.resolve(process.env.UPLOAD_DIR ?? './uploads', 'sms'));
  }
  return null;
}
