import { formatEuros } from '@/domain/compose';
import { STEP_LABELS, type StepKind } from '@/domain/scenario';
import type { MailTransport } from '@/server/mail/transport';
import { textToHtml } from '@/domain/compose';
import { messageLink } from '@/server/tokens';

export interface NoticeLine {
  messageId: string;
  clientName: string;
  invoiceNumber: string;
  outstanding: number;
  kind: StepKind;
}

export async function sendDailyNotice(transport: MailTransport, to: string, lines: NoticeLine[]): Promise<void> {
  const n = lines.length;
  const text = [
    'Bonjour,',
    `Demain, Créancia enverra ${n === 1 ? 'cette relance' : 'ces relances'} en votre nom :`,
    lines
      .map((l) => `- ${l.clientName}, facture ${l.invoiceNumber}, ${formatEuros(l.outstanding)} restant dû : ${STEP_LABELS[l.kind].toLowerCase()}\n  Voir le message, signaler un paiement ou l'arrêter : ${messageLink(l.messageId)}`)
      .join('\n'),
    "Si l'une de ces factures a déjà été réglée, utilisez son lien : rien ne partira.",
    "L'équipe Créancia",
  ].join('\n\n');
  await transport.send({ to, fromName: 'Créancia', subject: `Demain, Créancia relancera ${n} client${n > 1 ? 's' : ''}`, text, html: textToHtml(text) });
}

export async function sendApprovalRequest(
  transport: MailTransport,
  to: string,
  m: { messageId: string; kind: StepKind; clientName: string; invoiceNumber: string; subject: string; preview: string },
): Promise<void> {
  const text = [
    'Bonjour,',
    `Ce message attend votre accord avant d'être envoyé à ${m.clientName} :`,
    `Objet : ${m.subject}\n\n${m.preview}`,
    `Approuver, refuser ou signaler un paiement : ${messageLink(m.messageId)}`,
    'Sans réponse de votre part sous 3 jours, ce message ne sera pas envoyé.',
    "L'équipe Créancia",
  ].join('\n\n');
  await transport.send({
    to,
    fromName: 'Créancia',
    subject: `À valider : ${STEP_LABELS[m.kind].toLowerCase()} pour ${m.clientName} (${m.invoiceNumber})`,
    text,
    html: textToHtml(text),
  });
}

export type PaymentSource = 'STRIPE' | 'BANQUE' | 'FACTURATION';

const SOURCES: Record<PaymentSource, { what: string; subject: string; fix: string }> = {
  STRIPE: { what: 'vos paiements Stripe', subject: 'Paiements Stripe non synchronisés', fix: 'Vérifiez votre compte Stripe (Réglages, Paiement en ligne).' },
  BANQUE: {
    what: 'votre compte bancaire', subject: 'Compte bancaire à reconnecter',
    fix: 'Votre banque demande sans doute une nouvelle autorisation : reconnectez-la dans Réglages, Compte bancaire. Vous pouvez aussi la déconnecter et noter vos paiements vous-même.',
  },
  FACTURATION: { what: 'votre logiciel de facturation', subject: 'Logiciel de facturation à reconnecter', fix: 'Vérifiez le jeton dans Réglages, Logiciel de facturation.' },
};

/** Au dirigeant, une fois par jour : une source de paiements n'a pas pu être relue, les relances attendent. */
export async function sendSyncAlert(transport: MailTransport, to: string, source: PaymentSource): Promise<void> {
  const s = SOURCES[source];
  const text = [
    'Bonjour,',
    `Créancia n'arrive plus à relire ${s.what}. Pour ne jamais relancer un client qui vient de payer, les relances prévues attendent : aucune n'est annulée.`,
    `${s.fix} Les envois reprendront d'eux-mêmes dès que la synchronisation refonctionne.`,
    "L'équipe Créancia",
  ].join('\n\n');
  await transport.send({ to, fromName: 'Créancia', subject: `${s.subject} : relances suspendues`, text, html: textToHtml(text) });
}

const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

export async function sendCollectiveProcedureAlert(
  transport: MailTransport, to: string, d: { clientName: string; clientId: string; publishedOn: string; deadline: string },
): Promise<void> {
  const base = (process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const text = [
    'Bonjour,',
    `${d.clientName} est en procédure collective : le jugement a été publié le ${frDate(d.publishedOn)}.`,
    `Les relances à ce client sont arrêtées. Pour être payé, déclarez votre créance au mandataire judiciaire avant le ${frDate(d.deadline)}.`,
    `Voir le client : ${base}/clients/${d.clientId}`,
    "L'équipe Créancia",
  ].join('\n\n');
  await transport.send({ to, fromName: 'Créancia', subject: `${d.clientName} est en procédure collective`, text, html: textToHtml(text) });
}
