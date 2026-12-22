import { disputeConsequence } from '@/domain/dossier';
import { formatEuros, frDate, groupIban, textToHtml } from '@/domain/compose';
import type { Cents, ISODate } from '@/domain/types';
import type { MailTransport } from '@/server/mail/transport';
import { debtorLink } from '@/server/tokens';

import { DISPUTE_LABELS, type DisputeReasonCode } from '@/domain/dispute';

export { DISPUTE_LABELS, type DisputeReasonCode };

export const appUrl = (path: string) => `${(process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '')}${path}`;
export const SIGN_OFF = "L'équipe Créancia";

export async function send(transport: MailTransport, to: string, fromName: string, subject: string, lines: string[], replyTo?: string) {
  const text = lines.join('\n\n');
  await transport.send({ to, fromName, replyTo, subject, text, html: textToHtml(text) });
}

export interface PlanMailInput {
  orgName: string;
  clientName: string;
  invoiceId: string;
  invoiceNumber: string;
  installments: { dueDate: ISODate; amount: Cents }[];
  iban: string | null;
  bic: string | null;
  /** Pénalités et indemnité déjà réclamées, hors échéancier (dirigeant seulement). */
  chargesLeftOut?: Cents;
  /** Un dossier est chez le commissaire de justice (dirigeant seulement). */
  procedureOpen?: boolean;
}

const scheduleLines = (p: PlanMailInput) => p.installments.map((i, n) => `- ${n + 1}. le ${frDate(i.dueDate)} : ${formatEuros(i.amount)}`).join('\n');

/** Au dirigeant : échéancier accepté automatiquement, ou à examiner. */
export async function notifyBossPlan(transport: MailTransport, to: string, p: PlanMailInput, accepted: boolean) {
  await send(transport, to, 'Créancia', `${accepted ? 'Échéancier accepté' : 'Échéancier à examiner'} : ${p.clientName} (${p.invoiceNumber})`, [
    'Bonjour,',
    accepted
      ? `${p.clientName} a choisi de régler la facture ${p.invoiceNumber} en ${p.installments.length} fois, dans les limites que vous avez fixées. L'échéancier est accepté et les relances sont arrêtées.`
      : p.procedureOpen
        ? `${p.clientName} propose de régler la facture ${p.invoiceNumber} en ${p.installments.length} fois. Le dossier de cette facture est chez votre commissaire de justice : prévenez-le avant d'accepter ou de refuser.`
        : `${p.clientName} propose de régler la facture ${p.invoiceNumber} en ${p.installments.length} fois. Cette proposition demande votre accord. Les relances sont suspendues en attendant votre décision.`,
    scheduleLines(p),
    ...(p.chargesLeftOut
      ? [`Les pénalités de retard et l'indemnité déjà réclamées (${formatEuros(p.chargesLeftOut)}) ne font pas partie de l'échéancier : vous pourrez les demander à part.`]
      : []),
    `${accepted ? 'Voir la facture' : 'Accepter ou refuser'} : ${appUrl(`/factures/${p.invoiceId}`)}`,
    SIGN_OFF,
  ]);
}

/** Au débiteur : son échéancier accepté, ou sa proposition transmise, ou refusée. */
export async function notifyDebtorPlan(transport: MailTransport, to: string, p: PlanMailInput, outcome: 'ACCEPTE' | 'TRANSMIS' | 'REFUSE', replyTo?: string) {
  const subject = {
    ACCEPTE: `Votre échéancier pour la facture ${p.invoiceNumber} est accepté`,
    TRANSMIS: `Votre proposition d'échéancier pour la facture ${p.invoiceNumber}`,
    REFUSE: `Votre proposition d'échéancier pour la facture ${p.invoiceNumber}`,
  }[outcome];
  const body =
    outcome === 'ACCEPTE'
      ? [
          `${p.orgName} accepte que vous régliez la facture ${p.invoiceNumber} selon ce calendrier :`,
          scheduleLines(p),
          ...(p.iban ? [`Règlement par virement : IBAN ${groupIban(p.iban)}${p.bic ? `, BIC ${p.bic}` : ''} — référence ${p.invoiceNumber}`] : []),
          `Payer en ligne ou suivre votre échéancier : ${debtorLink(p.invoiceId)}`,
        ]
      : outcome === 'TRANSMIS'
        ? [`Votre proposition de régler la facture ${p.invoiceNumber} en ${p.installments.length} fois a été transmise à ${p.orgName}, qui vous répondra.`]
        : [`${p.orgName} n'a pas retenu votre proposition d'échéancier pour la facture ${p.invoiceNumber} et vous recontactera.`, `Votre espace : ${debtorLink(p.invoiceId)}`];
  await send(transport, to, `${p.orgName} (via Créancia)`, subject, ['Bonjour,', ...body, `Cordialement,\n${p.orgName}`], replyTo);
}

/** Au dirigeant : litige signalé par le client. */
export async function notifyBossDispute(
  transport: MailTransport,
  to: string,
  d: { clientName: string; invoiceId: string; invoiceNumber: string; reason: DisputeReasonCode; comment: string; pieces: number },
) {
  await send(transport, to, 'Créancia', `Problème signalé par ${d.clientName} sur la facture ${d.invoiceNumber}`, [
    'Bonjour,',
    `${d.clientName} signale un problème sur la facture ${d.invoiceNumber}. Les relances sont arrêtées sur cette facture.`,
    `Motif : ${DISPUTE_LABELS[d.reason]}${d.comment ? `\nCommentaire : ${d.comment}` : ''}${d.pieces ? `\nPièces jointes : ${d.pieces}` : ''}`,
    `Voir le litige : ${appUrl(`/factures/${d.invoiceId}`)}`,
    SIGN_OFF,
  ]);
}

/** Au dirigeant : échéancier non respecté, les relances reprennent. */
export async function notifyBossPlanBroken(transport: MailTransport, to: string, d: { clientName: string; invoiceId: string; invoiceNumber: string }) {
  await send(transport, to, 'Créancia', `Échéancier non respecté : ${d.clientName} (${d.invoiceNumber})`, [
    'Bonjour,',
    `${d.clientName} n'a pas réglé une mensualité de son échéancier pour la facture ${d.invoiceNumber}. Les relances reprennent.`,
    `Voir la facture : ${appUrl(`/factures/${d.invoiceId}`)}`,
    SIGN_OFF,
  ]);
}

/** Au dirigeant : le prélèvement validé par son client n'a pas abouti. */
export async function notifyBossDebitFailed(transport: MailTransport, to: string, d: { clientName: string; invoiceId: string; invoiceNumber: string }) {
  await send(transport, to, 'Créancia', `Prélèvement non abouti : ${d.clientName} (${d.invoiceNumber})`, [
    'Bonjour,',
    `Le prélèvement validé par ${d.clientName} pour la facture ${d.invoiceNumber} n'a pas abouti. La somme reste due et les relances ne sont plus suspendues par ce prélèvement.`,
    `Voir la facture : ${appUrl(`/factures/${d.invoiceId}`)}`,
    SIGN_OFF,
  ]);
}

/** Au dirigeant : paiement reçu en ligne. */
export async function notifyBossPayment(
  transport: MailTransport, to: string, d: { clientName: string; invoiceId: string; invoiceNumber: string; amount: Cents; procedureOpen?: boolean; means?: 'en ligne' | 'par virement' },
) {
  await send(transport, to, 'Créancia', `Paiement reçu : ${formatEuros(d.amount)} pour la facture ${d.invoiceNumber}`, [
    'Bonjour,',
    `${d.clientName} a payé ${formatEuros(d.amount)} ${d.means ?? 'en ligne'} pour la facture ${d.invoiceNumber}. Les relances sont arrêtées sur cette facture.`,
    ...(d.procedureOpen ? ['Un dossier est chez votre commissaire de justice : prévenez-le de ce paiement.'] : []),
    `Voir la facture : ${appUrl(`/factures/${d.invoiceId}`)}`,
    SIGN_OFF,
  ]);
}

/** Virements reçus dont la facture n'est pas certaine : les relances concernées attendent. */
export async function notifyBossTransfers(transport: MailTransport, to: string, transfers: Array<{ date: ISODate; amount: Cents; label: string }>) {
  const n = transfers.length;
  await send(transport, to, 'Créancia', n > 1 ? `${n} virements à confirmer` : 'Un virement à confirmer', [
    'Bonjour,',
    `Votre compte a reçu ${n > 1 ? 'ces virements' : 'ce virement'}, qui ${n > 1 ? 'correspondent' : 'correspond'} peut-être à une facture :`,
    transfers.map((t) => `- ${frDate(t.date)}, ${formatEuros(t.amount)} : ${t.label}`).join('\n'),
    "Dites-nous de quelle facture il s'agit. En attendant, vos clients concernés ne sont pas relancés.",
    `Répondre : ${appUrl('/virements')}`,
    SIGN_OFF,
  ]);
}

export async function notifyBossDisputeDuringProcedure(
  transport: MailTransport, to: string, d: { clientName: string; invoiceId: string; invoiceNumber: string; procedureType: string },
) {
  await send(transport, to, 'Créancia', `Urgent : ${d.clientName} conteste la facture ${d.invoiceNumber}`, [
    'Bonjour,',
    `Prévenez votre commissaire de justice : votre client conteste la facture, ${disputeConsequence(d.procedureType)}.`,
    `${d.clientName} vient de signaler un problème sur la facture ${d.invoiceNumber}, dont le dossier est chez votre commissaire de justice.`,
    `Voir la facture : ${appUrl(`/factures/${d.invoiceId}`)}`,
    SIGN_OFF,
  ]);
}

