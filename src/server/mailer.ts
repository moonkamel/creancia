import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Lot 1 : aucun prestataire d'envoi n'est branché. Les messages sont écrits dans
 * UPLOAD_DIR/mails/*.json (développement et tests). Le vrai transport arrive au lot 2.
 */
export async function sendMail(mail: Mail): Promise<void> {
  if (process.env.NODE_ENV === 'production' && process.env.CREANCIA_ALLOW_FILE_MAILER !== '1') {
    // Les messages contiennent des liens de connexion : jamais en clair sur disque ou dans les journaux en production.
    throw new Error("Aucun transport d'e-mail configuré pour la production.");
  }
  const dir = path.join(process.env.UPLOAD_DIR ?? './uploads', 'mails');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${Date.now()}-${randomUUID()}.json`), JSON.stringify(mail, null, 2));
  if (process.env.NODE_ENV === 'development') console.info(`[mail] ${mail.subject} → ${mail.to}\n${mail.text}`);
}
