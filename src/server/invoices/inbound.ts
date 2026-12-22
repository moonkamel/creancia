import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { todayParis } from '@/domain/dates';
import { Prisma, type InboundEmail } from '@/generated/prisma/client';
import { defaultReader, type ReadFn } from '@/server/ai/invoice-reader';
import { recordAudit } from '@/server/audit';
import { BOSS_ORDER } from '@/server/boss';
import { prisma } from '@/server/db';
import { appUrl, send, SIGN_OFF } from '@/server/debtor/notify';
import { getTransport, UncertainSendError, type MailTransport } from '@/server/mail/transport';
import { MAX_UPLOAD_BYTES } from '@/server/storage';
import { DraftError, readDraft, receiveDraft } from './drafts';

// ─── Adresse de réception ────────────────────────────────────────────────

const ALIAS_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

const inboundDomain = () => process.env.INBOUND_DOMAIN?.trim().toLowerCase() || null;

function newAlias(orgName: string): string {
  const slug = orgName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 30)
    .replace(/^-+|-+$/g, '');
  const random = Array.from({ length: 6 }, () => ALIAS_CHARS[randomInt(ALIAS_CHARS.length)]).join('');
  return `${slug || 'entreprise'}-${random}`;
}

const addressOf = (alias: string, domain: string) => `factures+${alias}@${domain}`;

/** Adresse de réception de l'entreprise, créée au premier affichage. `null` si le service n'est pas configuré. */
export async function ensureInboundAddress(orgId: string): Promise<string | null> {
  const domain = inboundDomain();
  if (!domain) return null;
  const org = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
  if (org.inboundAlias) return addressOf(org.inboundAlias, domain);
  // Deux affichages simultanés : le premier alias écrit est gardé.
  await prisma.organisation.updateMany({ where: { id: orgId, inboundAlias: null }, data: { inboundAlias: newAlias(org.name) } });
  const { inboundAlias } = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
  return addressOf(inboundAlias!, domain);
}

/** Nouvelle adresse : l'ancienne cesse aussitôt de fonctionner. */
export async function renewInboundAddress(orgId: string): Promise<string | null> {
  const domain = inboundDomain();
  if (!domain) return null;
  const org = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
  const alias = newAlias(org.name);
  await prisma.organisation.update({ where: { id: orgId }, data: { inboundAlias: alias } });
  return addressOf(alias, domain);
}

// ─── Réception ───────────────────────────────────────────────────────────

export interface InboundAttachment {
  name: string;
  contentType: string;
  token: string;
}

export interface InboundMail {
  messageId: string;
  sender: string;
  /** Enveloppe, À et Cc : l'adresse de réception peut être en copie cachée. */
  recipients: string[];
  /** Destinataires directs seulement. */
  to: string[];
  subject: string;
  attachments: InboundAttachment[];
}

const Mailbox = z.union([z.string(), z.object({ Address: z.string() }).transform((m) => m.Address)]);
const Mailboxes = z.array(Mailbox).nullish().transform((l) => (l ?? []).map((a) => a.trim().toLowerCase()));

const Item = z.object({
  MessageId: z.string().min(1),
  From: Mailbox,
  To: Mailboxes,
  Cc: Mailboxes,
  Recipients: Mailboxes,
  Subject: z.string().nullish(),
  Attachments: z
    .array(z.object({ Name: z.string().nullish(), ContentType: z.string().nullish(), DownloadToken: z.string().min(1) }))
    .nullish(),
});
const Payload = z.object({ items: z.array(z.unknown()) });

/** Les noms de champs suffisent à comprendre un changement de format ; jamais le contenu de l'e-mail. */
export const fieldNames = (o: unknown): string => (o && typeof o === 'object' ? Object.keys(o).slice(0, 40).join(', ') : typeof o);
const report = (what: string, item: unknown) => console.error(`[factures] e-mail entrant : ${what} ; clés reçues : ${fieldNames(item)}`);

/**
 * Seule fonction qui connaît les noms de champs de Brevo. Un élément mal formé est signalé et laissé de côté ;
 * lève une erreur si aucun n'est lisible.
 */
export function parseInboundPayload(body: unknown): InboundMail[] {
  const { items } = Payload.parse(body);
  const read = items.flatMap((item) => {
    const { data: m, success } = Item.safeParse(item);
    if (!success) {
      report('élément illisible', item);
      return [];
    }
    if (![...m.Recipients, ...m.To, ...m.Cc].length) report('aucun destinataire trouvé', item);
    if (m.Attachments === undefined) report('champ Attachments absent', item);
    return [m];
  });
  if (items.length && !read.length) throw new Error('aucun e-mail lisible');
  return read.map((m) => ({
    messageId: m.MessageId,
    sender: m.From.trim().toLowerCase(),
    recipients: [...new Set([...m.Recipients, ...m.To, ...m.Cc])],
    to: m.To,
    subject: (m.Subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
    attachments: (m.Attachments ?? []).map((a) => ({ name: a.Name ?? 'piece', contentType: a.ContentType ?? '', token: a.DownloadToken })),
  }));
}

function aliasesOf(mail: InboundMail, domain: string): string[] {
  return mail.recipients.flatMap((r) => {
    const m = /^factures\+([a-z0-9-]+)@(.+)$/.exec(r);
    return m && m[2] === domain ? [m[1]] : [];
  });
}

/** Enregistre les e-mails adressés à une entreprise connue ; les autres sont ignorés sans le dire. */
export async function recordInbound(mails: InboundMail[]): Promise<void> {
  const domain = inboundDomain();
  if (!domain) return;
  for (const mail of mails) {
    const aliases = aliasesOf(mail, domain);
    if (!aliases.length) console.error('[factures] e-mail entrant : aucun destinataire à une adresse de réception');
    const orgs = await prisma.organisation.findMany({ where: { inboundAlias: { in: aliases } }, select: { id: true } });
    for (const { id: organisationId } of orgs) {
      const { count } = await prisma.inboundEmail.createMany({
        data: {
          organisationId,
          messageId: mail.messageId,
          sender: mail.sender,
          recipients: { to: mail.to },
          subject: mail.subject,
          attachments: mail.attachments as unknown as Prisma.InputJsonValue,
        },
        skipDuplicates: true,
      });
      if (count) await recordAudit(organisationId, 'e-mail', 'EMAIL_RECU', { pieces: mail.attachments.length });
    }
  }
}

/** E-mails non pris en entier, tant que le dirigeant n'en a pas pris note : la notification a pu se perdre. */
export function listInboundProblems(orgId: string): Promise<InboundEmail[]> {
  return prisma.inboundEmail.findMany({ where: { organisationId: orgId, problem: { not: null } }, orderBy: { receivedAt: 'desc' }, take: 20 });
}

export async function dismissInboundProblem(orgId: string, emailId: string): Promise<void> {
  await prisma.inboundEmail.updateMany({ where: { id: emailId, organisationId: orgId }, data: { problem: null } });
}

// ─── Traitement ──────────────────────────────────────────────────────────

const DOWNLOAD_TIMEOUT_MS = 30_000;
const RETRY_MINUTES = [5, 15, 60, 240];
const MAX_PDFS = 10;
const BATCH = 20;
/** Un passage ne commence plus rien après ce délai : le suivant reprend où il s'est arrêté. */
const RUN_BUDGET_MS = 50_000;

class TooLargeError extends Error {}

/** Télécharge une pièce chez Brevo, en s'arrêtant dès qu'elle dépasse la taille admise. */
export async function downloadAttachment(token: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) throw new Error('BREVO_API_KEY manquante : pièces des e-mails non téléchargeables');
  const res = await fetchImpl(`https://api.brevo.com/v3/inbound/attachments/${encodeURIComponent(token)}`, {
    headers: { 'api-key': key },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    // Une redirection emporterait la clé d'API vers un autre serveur.
    redirect: 'error',
  });
  if (!res.ok || !res.body) throw new Error(`téléchargement refusé (HTTP ${res.status})`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_UPLOAD_BYTES) throw new TooLargeError('pièce trop volumineuse');
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export interface IncomingOptions {
  now: Date;
  reader?: ReadFn | null;
  fetchImpl?: typeof fetch;
  transport?: MailTransport;
}

export interface IncomingReport {
  emails: number;
  drafts: number;
  failed: number;
}

/** Écrit au dirigeant. Un échec d'envoi n'interrompt jamais le traitement ; il est rendu à l'appelant. */
async function tellBoss(orgId: string, transport: MailTransport | undefined, subject: string, lines: string[]): Promise<'ENVOYE' | 'INCERTAIN' | 'ECHEC'> {
  const boss = await prisma.user.findFirst({ where: { organisationId: orgId }, orderBy: BOSS_ORDER });
  if (!boss) return 'ECHEC';
  try {
    await send(transport ?? getTransport(), boss.email, 'Créancia', subject, ['Bonjour,', ...lines, SIGN_OFF]);
    return 'ENVOYE';
  } catch (e) {
    console.error('[factures] notification non envoyée :', (e as Error).message);
    return e instanceof UncertainSendError ? 'INCERTAIN' : 'ECHEC';
  }
}

const isPdf = (a: InboundAttachment) => a.contentType.toLowerCase().startsWith('application/pdf') || /\.pdf$/i.test(a.name);
const quoted = (email: InboundEmail) => (email.subject ? `« ${email.subject} »` : 'sans objet');

async function handleEmail(email: InboundEmail, opts: IncomingOptions): Promise<void> {
  const orgId = email.organisationId;
  const org = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId }, include: { users: { select: { email: true } } } });
  const own = new Set([...org.users.map((u) => u.email), org.replyToEmail ?? ''].filter(Boolean).map((a) => a.toLowerCase()));
  const senderKnown = own.has(email.sender);
  const domain = inboundDomain();
  const direct = (email.recipients as { to: string[] }).to.filter((a) => !own.has(a) && a !== email.sender && !(domain && a.endsWith(`@${domain}`)));
  const pdfs = (email.attachments as unknown as InboundAttachment[]).filter(isPdf);
  const problems: string[] = [];

  for (const a of pdfs.slice(0, MAX_PDFS)) {
    try {
      const bytes = await downloadAttachment(a.token, opts.fetchImpl);
      await receiveDraft(
        orgId,
        {
          bytes, originalName: a.name, mimeType: 'application/pdf', source: 'EMAIL', senderEmail: email.sender, senderKnown,
          // La facture envoyée à son client donne l'adresse de ce client.
          ...(senderKnown && direct.length === 1 ? { suggestedClientEmail: direct[0] } : {}),
        },
        'e-mail',
      );
    } catch (e) {
      if (e instanceof TooLargeError) problems.push(`« ${a.name} » dépasse 10 Mo.`);
      else if (e instanceof DraftError) problems.push(`« ${a.name} » : ${e.message}`);
      else throw e;
    }
  }
  if (pdfs.length > MAX_PDFS) problems.push(`Cet e-mail contenait ${pdfs.length} factures : seules les ${MAX_PDFS} premières ont été prises.`);
  await prisma.inboundEmail.update({ where: { id: email.id }, data: { status: 'TRAITE', problem: problems.join('\n') || null } });

  if (problems.length) {
    await tellBoss(orgId, opts.transport, 'Des factures reçues par e-mail n’ont pas été prises', [
      `Dans l'e-mail ${quoted(email)} reçu de ${email.sender} :`,
      problems.map((p) => `- ${p}`).join('\n'),
      `Vous pouvez les déposer ici : ${appUrl('/import')}`,
    ]);
  }
  if (!pdfs.length && senderKnown) await tellNoInvoice(email, opts);
}

/** Une fois par jour au plus : un transfert automatique de la boîte du dirigeant ferait sinon tourner ce message en boucle. */
async function tellNoInvoice(email: InboundEmail, opts: IncomingOptions): Promise<void> {
  const today = todayParis(opts.now);
  const action = 'EMAIL_SANS_FACTURE';
  const already = await prisma.auditEvent.count({
    where: { organisationId: email.organisationId, action, payload: { path: ['jour'], equals: today } },
  });
  if (already) return;
  await recordAudit(email.organisationId, 'e-mail', action, { jour: today });
  await tellBoss(email.organisationId, opts.transport, 'Aucune facture trouvée dans votre e-mail', [
    `Nous n'avons trouvé aucune facture PDF dans votre e-mail ${quoted(email)}.`,
    `Joignez la facture en PDF, ou déposez-la ici : ${appUrl('/import')}`,
  ]);
}

/** Prévient chaque entreprise au plus une fois par jour, entre 7 h et 20 h. */
async function notifyDrafts(opts: IncomingOptions): Promise<void> {
  const hour = Number(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: 'numeric', hourCycle: 'h23' }).formatToParts(opts.now).find((p) => p.type === 'hour')?.value);
  if (hour < 7 || hour >= 20) return;
  const today = todayParis(opts.now);
  const notToday = { OR: [{ draftsNotifiedOn: null }, { draftsNotifiedOn: { not: today } }] };
  const drafts = await prisma.invoiceDraft.findMany({
    where: { source: 'EMAIL', status: 'A_VERIFIER', organisation: notToday },
    select: { organisationId: true, createdAt: true, organisation: { select: { draftsNotifiedOn: true } } },
  });
  // Arrivée le jour du dernier message ou depuis : peut-être pas encore annoncée.
  const orgs = new Map(
    drafts
      .filter((d) => !d.organisation.draftsNotifiedOn || todayParis(d.createdAt) >= d.organisation.draftsNotifiedOn)
      .map((d) => [d.organisationId, d.organisation.draftsNotifiedOn]),
  );
  for (const [orgId, before] of orgs) {
    const { count } = await prisma.organisation.updateMany({ where: { id: orgId, ...notToday }, data: { draftsNotifiedOn: today } });
    if (count === 0) continue;
    const n = await prisma.invoiceDraft.count({ where: { organisationId: orgId, status: 'A_VERIFIER' } });
    const result = await tellBoss(orgId, opts.transport, `${n} facture${n > 1 ? 's' : ''} à vérifier`, [
      n > 1
        ? `${n} factures sont prêtes. Vérifiez-les pour que Créancia les suive ; aucune relance ne part avant votre confirmation.`
        : 'Une facture est prête. Vérifiez-la pour que Créancia la suive ; aucune relance ne part avant votre confirmation.',
      `Vérifier : ${appUrl('/factures/a-verifier')}`,
    ]);
    if (result === 'ECHEC') await prisma.organisation.update({ where: { id: orgId }, data: { draftsNotifiedOn: before } });
  }
}

/** E-mails à traiter, puis documents jamais lus, puis notifications. Appelé chaque minute par le planificateur. */
export async function processIncoming(opts: IncomingOptions): Promise<IncomingReport> {
  const report: IncomingReport = { emails: 0, drafts: 0, failed: 0 };
  const startedAt = Date.now();
  const timeLeft = () => Date.now() - startedAt < RUN_BUDGET_MS;
  const reader = opts.reader === undefined ? defaultReader() : opts.reader;

  const due = await prisma.inboundEmail.findMany({ where: { status: 'RECU', nextAttemptAt: { lte: opts.now } }, orderBy: { receivedAt: 'asc' }, take: BATCH });
  for (const email of due) {
    if (!timeLeft()) break;
    // La date du prochain essai est posée avant de commencer : elle sert aussi de réservation si le serveur s'arrête.
    const delay = RETRY_MINUTES[Math.min(email.attempts, RETRY_MINUTES.length - 1)];
    const { count } = await prisma.inboundEmail.updateMany({
      where: { id: email.id, status: 'RECU', attempts: email.attempts, nextAttemptAt: email.nextAttemptAt },
      data: { attempts: { increment: 1 }, nextAttemptAt: new Date(opts.now.getTime() + delay * 60_000) },
    });
    if (count === 0) continue;
    try {
      await handleEmail(email, opts);
      report.emails++;
    } catch (e) {
      report.failed++;
      console.error(`[factures] e-mail ${email.id}, essai ${email.attempts + 1} :`, (e as Error).message);
      if (email.attempts < RETRY_MINUTES.length) continue;
      await prisma.inboundEmail.update({ where: { id: email.id }, data: { status: 'ECHEC', problem: "Nous n'avons pas pu récupérer les pièces de cet e-mail." } });
      await tellBoss(email.organisationId, opts.transport, 'Un e-mail de factures n’a pas pu être traité', [
        `Nous n'avons pas pu récupérer les pièces de l'e-mail ${quoted(email)} reçu de ${email.sender}.`,
        `Déposez ces factures ici : ${appUrl('/import')}`,
      ]);
    }
  }

  // Un dépôt est lu aussitôt par la page : on ne reprend que ceux qu'elle a laissés en plan.
  const abandoned = new Date(opts.now.getTime() - 5 * 60_000);
  const unread = await prisma.invoiceDraft.findMany({
    where: { status: 'RECUE', OR: [{ source: 'EMAIL' }, { createdAt: { lt: abandoned } }] },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
    select: { id: true },
  });
  for (const { id } of unread) {
    if (!timeLeft()) break;
    await readDraft(id, { reader, now: opts.now });
    report.drafts++;
  }

  await notifyDrafts(opts);
  return report;
}
