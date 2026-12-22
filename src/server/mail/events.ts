import { orgDir } from '@/server/storage';
import { BOSS_ORDER } from '@/server/boss';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { SIGN_OFF, appUrl, send } from '@/server/debtor/notify';
import { getTransport, type MailTransport } from '@/server/mail/transport';

export interface MailEvent {
  event: string;
  messageId: string;
  email: string;
  date: Date;
}

export type MailEventOutcome = 'REMIS' | 'REJETE' | 'DEJA_VU' | 'IGNORE';

const BOUNCES = ['hard_bounce', 'invalid_email', 'blocked'];

/**
 * Remise ou rejet d'une relance, signalé par le prestataire d'e-mail.
 * [choix Claude, à valider par le juriste] la remise d'une relance qui cite la facture vaut preuve de réception.
 */
export async function recordMailEvent(e: MailEvent, transport?: MailTransport): Promise<MailEventOutcome> {
  const isDelivery = e.event === 'delivered';
  if (!isDelivery && !BOUNCES.includes(e.event)) return 'IGNORE';
  if (!e.messageId) return 'IGNORE';
  const msg = await findEventMessage(e.messageId);
  if (!msg) return 'IGNORE';

  if (isDelivery) {
    // updateMany conditionnel : un événement rejoué, même en parallèle, n'est compté qu'une fois.
    const first = await prisma.message.updateMany({ where: { id: msg.id, deliveredAt: null }, data: { deliveredAt: e.date } });
    if (first.count === 0) return 'DEJA_VU';
    try {
      await recordDeliveryProof(e, msg);
    } catch (err) {
      // Rouvre l'événement : Brevo le renverra (réponse en erreur) et la preuve sera créée au nouvel essai.
      await prisma.message.update({ where: { id: msg.id }, data: { deliveredAt: null } });
      throw err;
    }
    await recordAudit(msg.organisationId, 'brevo', 'email.remis', { messageId: msg.id, invoiceId: msg.invoiceId });
    return 'REMIS';
  }
  return recordBounce(e, msg, transport);
}

type EventMessage = NonNullable<Awaited<ReturnType<typeof findEventMessage>>>;

/** Brevo rend l'identifiant entre chevrons à l'envoi, et sans chevrons dans ses notifications. */
function findEventMessage(messageId: string) {
  const bare = messageId.trim().replace(/^<|>$/g, '');
  return prisma.message.findFirst({
    where: { providerId: { in: [bare, `<${bare}>`] }, status: 'ENVOYE' },
    include: { invoice: { include: { client: true } } },
  });
}

async function recordDeliveryProof(e: MailEvent, msg: EventMessage): Promise<void> {
  const exists = await prisma.proofPiece.findFirst({ where: { invoiceId: msg.invoiceId, type: 'PREUVE_RECEPTION', source: 'EMAIL_REMIS' } });
  if (!exists) {
    const dir = orgDir(msg.organisationId);
    await mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `remise-${msg.id}.txt`);
    await writeFile(
      filePath,
      [
        `Destinataire : ${e.email || msg.invoice.client.email || ''}`,
        `Objet : ${msg.subject}`,
        `Remis le : ${e.date.toISOString()}`,
        `Identifiant du message : ${e.messageId}`,
        'Source : accusé de remise du prestataire d’envoi (Brevo).',
      ].join('\n') + '\n',
    );
    await prisma.proofPiece.create({
      data: {
        invoiceId: msg.invoiceId,
        type: 'PREUVE_RECEPTION',
        filePath,
        originalName: `remise-${msg.invoice.number}.txt`.replace(/[^A-Za-z0-9._-]/g, '_'),
        source: 'EMAIL_REMIS',
      },
    });
  }
}

async function recordBounce(e: MailEvent, msg: EventMessage, transport?: MailTransport): Promise<MailEventOutcome> {
  const first = await prisma.message.updateMany({ where: { id: msg.id, bouncedAt: null }, data: { bouncedAt: e.date } });
  if (first.count === 0) return 'DEJA_VU';
  try {
    await alertBounce(e, msg, transport);
  } catch (err) {
    await prisma.message.update({ where: { id: msg.id }, data: { bouncedAt: null } });
    throw err;
  }
  await recordAudit(msg.organisationId, 'brevo', 'email.rejete', { messageId: msg.id, evenement: e.event, email: e.email });
  return 'REJETE';
}

async function alertBounce(e: MailEvent, msg: EventMessage, transport?: MailTransport): Promise<void> {
  const boss = await prisma.user.findFirst({ where: { organisationId: msg.organisationId }, orderBy: BOSS_ORDER });
  const address = e.email || msg.invoice.client.email || '';
  if (boss) {
    await send(transport ?? getTransport(), boss.email, 'Créancia', `Relance non reçue par ${msg.invoice.client.name}`, [
      'Bonjour,',
      `L'adresse ${address} de ${msg.invoice.client.name} ne reçoit pas vos relances : corrigez-la sur la fiche client.`,
      `Voir le client : ${appUrl(`/clients/${msg.invoice.clientId}`)}`,
      SIGN_OFF,
    ]);
  }
}
