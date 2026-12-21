import { getTransport } from '@/server/mail/transport';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** E-mails système (connexion, préavis, validations) envoyés au nom de Créancia. */
export async function sendMail(mail: Mail): Promise<void> {
  await getTransport().send({ ...mail, fromName: 'Créancia' });
}
