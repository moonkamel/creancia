import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { draftChecks, proposedValues, type DraftChecks, type DraftValues, type ExistingInvoice, type ReadInvoice } from '@/domain/draft';
import { invoiceDataError } from '@/domain/invoice-rules';
import { Prisma, type InvoiceDraft } from '@/generated/prisma/client';
import { toReadInvoice, type ReadableFile, type ReadFn } from '@/server/ai/invoice-reader';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { parseFrenchAmount, parseFrenchDate } from '@/server/import/csv';
import { upsertInvoiceTx, type InvoiceUpsert } from '@/server/repos/invoices';
import { isValidSiren } from '@/server/sirene';
import { contentMatches, MAX_UPLOAD_BYTES, saveBytes } from '@/server/storage';
import { parseFacturX } from './facturx';
import { readPdf } from './pdf';

/** Types acceptés, avec l'extension qui donne leur signature. */
const TYPES: Record<string, string> = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg' };
const MAX_PENDING = 200;
/** Une lecture plus ancienne est tenue pour abandonnée (serveur arrêté). */
const CLAIM_MS = 5 * 60_000;
const PENDING: Array<'RECUE' | 'A_VERIFIER'> = ['RECUE', 'A_VERIFIER'];

/** Au-delà, la lecture est tenue pour impossible : le document serait sinon repris sans fin. */
const MAX_READS = 2;

const READ_FAILED = 'Lecture automatique impossible : complétez les champs.';
const NOT_FOUND = "Cette facture à vérifier n'existe plus.";
const alreadyExists = (number: string) => `La facture ${number} existe déjà : joignez ce document à son dossier.`;

export interface ReceivedFile {
  bytes: Uint8Array;
  originalName: string;
  mimeType: string;
  source: 'DEPOT' | 'EMAIL';
  senderEmail?: string;
  senderKnown?: boolean;
  suggestedClientEmail?: string;
}

export type ReceiveOutcome = 'NOUVELLE' | 'DEJA_RECUE' | 'DEJA_ENREGISTREE';

/** Erreur à afficher telle quelle au dirigeant. */
export class DraftError extends Error {}

function checkFile(f: ReceivedFile): void {
  const ext = TYPES[f.mimeType];
  if (!ext) throw new DraftError('Type de fichier non accepté : PDF, PNG ou JPEG uniquement.');
  if (f.bytes.byteLength > MAX_UPLOAD_BYTES) throw new DraftError('Fichier trop volumineux : 10 Mo au maximum.');
  if (!contentMatches(ext, f.bytes.subarray(0, 1024))) {
    throw new DraftError(`Le contenu de « ${f.originalName} » ne correspond pas à son type : vérifiez le fichier.`);
  }
}

const isDuplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/** Enregistre un document reçu. Le même fichier n'est jamais traité deux fois dans une entreprise. */
export async function receiveDraft(orgId: string, f: ReceivedFile, actor: string): Promise<{ draftId: string; outcome: ReceiveOutcome }> {
  checkFile(f);
  const sha256 = createHash('sha256').update(f.bytes).digest('hex');
  const existing = await prisma.invoiceDraft.findUnique({ where: { organisationId_sha256: { organisationId: orgId, sha256 } } });
  if (existing?.status === 'CONFIRMEE') return { draftId: existing.id, outcome: 'DEJA_ENREGISTREE' };
  // Écarté puis redéposé à la main : le dirigeant a changé d'avis. Un e-mail, lui, ne rouvre rien.
  if (existing && !(existing.status === 'ECARTEE' && f.source === 'DEPOT')) return { draftId: existing.id, outcome: 'DEJA_RECUE' };
  if ((await countDrafts(orgId)) >= MAX_PENDING) throw new DraftError("Vérifiez d'abord les factures en attente (200 au plus).");

  const saved = await saveBytes(orgId, f.originalName, f.bytes);
  const data = {
    status: 'RECUE' as const,
    source: f.source,
    filePath: saved.path,
    originalName: saved.originalName,
    mimeType: f.mimeType,
    senderEmail: f.senderEmail ?? null,
    senderKnown: f.senderKnown ?? true,
    suggestedClientEmail: f.suggestedClientEmail ?? null,
  };
  let draftId: string | null = null;
  try {
    if (existing) {
      const reset = { readAttempts: 0, readBy: null, readError: null, claimedAt: null, decidedAt: null, decidedBy: null };
      const { count } = await prisma.invoiceDraft.updateMany({ where: { id: existing.id, status: 'ECARTEE' }, data: { ...data, ...reset } });
      if (count === 1) draftId = existing.id;
    } else {
      draftId = (await prisma.invoiceDraft.create({ data: { ...data, organisationId: orgId, sha256 } })).id;
    }
  } catch (e) {
    await rm(saved.path, { force: true });
    if (!isDuplicate(e)) throw e;
  }
  if (!draftId) {
    // Le même fichier est arrivé en même temps par un autre chemin.
    await rm(saved.path, { force: true });
    const other = await prisma.invoiceDraft.findUniqueOrThrow({ where: { organisationId_sha256: { organisationId: orgId, sha256 } } });
    return { draftId: other.id, outcome: 'DEJA_RECUE' };
  }
  await recordAudit(orgId, actor, 'FACTURE_RECUE', { draftId, source: f.source });
  return { draftId, outcome: 'NOUVELLE' };
}

interface Reading {
  read: ReadInvoice | null;
  readBy: 'FACTUR_X' | 'IA' | null;
  readError: string | null;
}

const notRead = (readError: string): Reading => ({ read: null, readBy: null, readError });

/** Lit un document : données jointes d'abord, IA ensuite. */
export async function readBytes(bytes: Uint8Array, mimeType: string, reader: ReadFn | null, aiAllowed: boolean): Promise<Reading> {
  let text = '';
  if (mimeType === 'application/pdf') {
    const content = await readPdf(bytes);
    if ('error' in content) {
      return notRead(
        content.error === 'PROTEGE'
          ? 'Ce PDF est protégé par un mot de passe : complétez les champs.'
          : "Ce PDF n'a pas pu être ouvert : complétez les champs.",
      );
    }
    const attached = content.xml ? parseFacturX(content.xml) : null;
    if (attached) return { read: attached, readBy: 'FACTUR_X', readError: null };
    text = content.text;
  }
  if (!aiAllowed) return notRead("Document non lu : nous ne connaissons pas l'expéditeur.");
  if (!reader) return notRead("La lecture automatique n'est pas disponible : complétez les champs.");
  const raw = await reader({ bytes, mimeType: mimeType as ReadableFile['mimeType'] });
  return raw ? { read: toReadInvoice(raw, text), readBy: 'IA', readError: null } : notRead(READ_FAILED);
}

/**
 * Lit un document reçu : données jointes d'abord, IA ensuite. Finit toujours « à vérifier »,
 * avec la raison si rien n'a été lu. `allowAi` : le dirigeant accepte de lire un document d'expéditeur inconnu.
 */
export async function readDraft(draftId: string, opts: { reader: ReadFn | null; allowAi?: boolean; now?: Date }): Promise<void> {
  const claimedAt = opts.now ?? new Date();
  const free = { OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(claimedAt.getTime() - CLAIM_MS) } }] };
  const readable = opts.allowAi ? { OR: [{ status: 'RECUE' as const }, { status: 'A_VERIFIER' as const, readBy: null }] } : { status: 'RECUE' as const };
  const claimed = await prisma.invoiceDraft.updateMany({ where: { id: draftId, AND: [free, readable] }, data: { claimedAt, readAttempts: { increment: 1 } } });
  if (claimed.count === 0) return;
  const draft = await prisma.invoiceDraft.findUniqueOrThrow({ where: { id: draftId } });
  let result: Reading;
  try {
    // Une lecture demandée par le dirigeant est toujours tentée.
    const giveUp = draft.readAttempts > MAX_READS && !opts.allowAi;
    result = giveUp ? notRead(READ_FAILED) : await readBytes(new Uint8Array(await readFile(draft.filePath)), draft.mimeType, opts.reader, draft.senderKnown || opts.allowAi === true);
  } catch (e) {
    console.error(`Lecture de la facture à vérifier ${draftId} :`, (e as Error).message);
    result = notRead(READ_FAILED);
  }
  const { read, readBy, readError } = result;
  // Écartée ou reprise pendant la lecture : on n'écrit rien.
  const { count } = await prisma.invoiceDraft.updateMany({
    where: { id: draftId, claimedAt, status: { in: PENDING } },
    data: { status: 'A_VERIFIER', read: read ? (read as unknown as Prisma.InputJsonValue) : Prisma.DbNull, readBy, readError, claimedAt: null },
  });
  if (count === 1) await recordAudit(draft.organisationId, 'systeme', 'FACTURE_LUE', { draftId, par: readBy });
}

export function listDrafts(orgId: string): Promise<InvoiceDraft[]> {
  return prisma.invoiceDraft.findMany({ where: { organisationId: orgId, status: { in: PENDING } }, orderBy: { createdAt: 'asc' } });
}

export function countDrafts(orgId: string): Promise<number> {
  return prisma.invoiceDraft.count({ where: { organisationId: orgId, status: { in: PENDING } } });
}

const readOf = (draft: InvoiceDraft) => draft.read as unknown as ReadInvoice | null;

export type DraftView = InvoiceDraft & {
  values: DraftValues;
  checks: DraftChecks;
  /** Facture déjà enregistrée sous le numéro lu. */
  existing: ExistingInvoice | null;
  /** Clients qui ont une adresse e-mail : ils seront relancés même si le champ reste vide. */
  knownClients: Array<{ name: string; email: string }>;
};

/** Facture qui porte déjà ce numéro. */
export async function existingInvoice(orgId: string, number: string): Promise<ExistingInvoice | null> {
  const found = number
    ? await prisma.invoice.findUnique({ where: { organisationId_number: { organisationId: orgId, number } }, select: { number: true, amountTtc: true, client: { select: { name: true } } } })
    : null;
  return found && { number: found.number, clientName: found.client.name, amountTtc: found.amountTtc };
}

export async function getDraft(orgId: string, draftId: string): Promise<DraftView | null> {
  const draft = await prisma.invoiceDraft.findFirst({ where: { id: draftId, organisationId: orgId }, include: { organisation: true } });
  if (!draft) return null;
  const { organisation, ...rest } = draft;
  const clients = await prisma.client.findMany({ where: { organisationId: orgId }, select: { name: true, siren: true, email: true } });
  const values = proposedValues(readOf(draft), organisation, clients);
  values.clientEmail ||= draft.suggestedClientEmail ?? '';
  return {
    ...rest,
    values,
    checks: draftChecks(readOf(draft), organisation),
    existing: await existingInvoice(orgId, values.number),
    knownClients: clients.flatMap((c) => (c.email ? [{ name: c.name, email: c.email }] : [])),
  };
}

/** Valeurs du formulaire → facture ; lève une `DraftError` lisible. */
function toInvoice(values: DraftValues): InvoiceUpsert {
  const v = Object.fromEntries(Object.entries(values).map(([k, s]) => [k, String(s ?? '').trim()])) as unknown as DraftValues;
  const fail = (message: string): never => {
    throw new DraftError(`Vérifiez les champs : ${message}.`);
  };
  const parse = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (e) {
      return fail((e as Error).message);
    }
  };
  if (!v.number) fail('numéro de facture manquant');
  if (!v.clientName) fail('nom du client manquant');
  if (!v.issueDate) fail('date de facture manquante');
  if (!v.dueDate) fail("date d'échéance manquante");
  if (!v.amountTtc) fail('montant TTC manquant');
  const siren = v.clientSiren.replace(/\s/g, '');
  if (siren && !isValidSiren(siren)) fail('SIREN du client invalide (9 chiffres)');
  if (v.clientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.clientEmail)) fail('adresse e-mail du client invalide');
  const data: InvoiceUpsert = {
    number: v.number,
    clientName: v.clientName,
    issueDate: parse(() => parseFrenchDate(v.issueDate)),
    dueDate: parse(() => parseFrenchDate(v.dueDate)),
    amountTtc: parse(() => parseFrenchAmount(v.amountTtc)),
    ...(v.alreadyPaid ? { alreadyPaid: parse(() => parseFrenchAmount(v.alreadyPaid)) } : {}),
    ...(siren ? { clientSiren: siren } : {}),
    ...(v.clientEmail ? { clientEmail: v.clientEmail } : {}),
  };
  const error = invoiceDataError(data);
  if (error) fail(error);
  return data;
}

export type DecisionResult = { invoiceId: string } | { error: string };

/**
 * Passe la facture à « confirmée » et la relie à la facture que `link` renvoie, avec sa pièce.
 * Tout ou rien. Un second clic renvoie la même facture sans rien recréer.
 */
async function decide(
  orgId: string,
  draftId: string,
  actor: string,
  link: (tx: Prisma.TransactionClient, draft: InvoiceDraft & { organisation: { name: string; siren: string; paymentTermsDays: number } }) => Promise<string>,
): Promise<{ invoiceId: string; done: boolean }> {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.invoiceDraft.updateMany({
      where: { id: draftId, organisationId: orgId, status: 'A_VERIFIER' },
      data: { status: 'CONFIRMEE', decidedAt: new Date(), decidedBy: actor },
    });
    const draft = await tx.invoiceDraft.findFirst({ where: { id: draftId, organisationId: orgId }, include: { organisation: true } });
    if (!draft) throw new DraftError(NOT_FOUND);
    if (count === 0) {
      if (draft.invoiceId) return { invoiceId: draft.invoiceId, done: false };
      throw new DraftError(draft.status === 'RECUE' ? 'Lecture en cours : réessayez dans un instant.' : NOT_FOUND);
    }
    const invoiceId = await link(tx, draft);
    await tx.invoiceDraft.update({ where: { id: draftId }, data: { invoiceId } });
    await tx.proofPiece.create({
      data: {
        invoiceId,
        type: 'FACTURE',
        filePath: draft.filePath,
        originalName: draft.originalName,
        source: draft.source === 'EMAIL' ? 'IMPORT_EMAIL' : 'IMPORT_PDF',
      },
    });
    return { invoiceId, done: true };
  });
}

async function findInvoice(tx: Prisma.TransactionClient, orgId: string, number: string) {
  return tx.invoice.findUnique({ where: { organisationId_number: { organisationId: orgId, number } }, select: { id: true } });
}

/** Avoir, facture d'un fournisseur… : rien n'est enregistré ni joint sans la case cochée. */
function requireAck(draft: Parameters<Parameters<typeof decide>[3]>[1], ack: boolean): void {
  if (!ack && draftChecks(readOf(draft), draft.organisation).mustAck.length) {
    throw new DraftError('Cochez la case de vérification pour confirmer cette facture.');
  }
}

/** Crée la facture à partir des valeurs vérifiées. Ne modifie jamais une facture existante. */
export async function confirmDraft(orgId: string, draftId: string, values: DraftValues, ack: boolean, actor: string): Promise<DecisionResult> {
  const attempt = async (data: InvoiceUpsert) =>
    decide(orgId, draftId, actor, async (tx, draft) => {
      requireAck(draft, ack);
      if (await findInvoice(tx, orgId, data.number)) throw new DraftError(alreadyExists(data.number));
      const client = await tx.client.findUnique({ where: { organisationId_name: { organisationId: orgId, name: data.clientName } }, select: { siren: true } });
      if (client?.siren && data.clientSiren && client.siren !== data.clientSiren) {
        throw new DraftError(`Un client « ${data.clientName} » existe déjà avec un autre SIREN : précisez le nom (ville, par exemple).`);
      }
      const { id, created } = await upsertInvoiceTx(tx, orgId, data);
      // Créée au même instant par ailleurs : l'erreur annule la mise à jour qui vient d'être faite.
      if (!created) throw new DraftError(alreadyExists(data.number));
      return id;
    });
  try {
    const data = toInvoice(values);
    let result;
    try {
      result = await attempt(data);
    } catch (e) {
      // Même numéro (ou même client) créé au même instant : au second essai, il est visible.
      if (!isDuplicate(e)) throw e;
      result = await attempt(data);
    }
    if (result.done) await recordAudit(orgId, actor, 'FACTURE_CONFIRMEE', { draftId, invoiceId: result.invoiceId });
    return { invoiceId: result.invoiceId };
  } catch (e) {
    if (e instanceof DraftError) return { error: e.message };
    throw e;
  }
}

/** Joint le document au dossier de la facture qui porte ce numéro, sans rien changer d'autre. */
export async function attachDraft(orgId: string, draftId: string, number: string, ack: boolean, actor: string): Promise<DecisionResult> {
  try {
    const { invoiceId, done } = await decide(orgId, draftId, actor, async (tx, draft) => {
      requireAck(draft, ack);
      const invoice = await findInvoice(tx, orgId, number.trim());
      if (!invoice) throw new DraftError(`Aucune facture ne porte le numéro ${number.trim() || 'indiqué'}.`);
      return invoice.id;
    });
    if (done) await recordAudit(orgId, actor, 'FACTURE_JOINTE', { draftId, invoiceId });
    return { invoiceId };
  } catch (e) {
    if (e instanceof DraftError) return { error: e.message };
    throw e;
  }
}

/** Écarte un document : le fichier et ce qui y a été lu disparaissent, l'empreinte reste pour ne pas le reproposer. */
export async function discardDraft(orgId: string, draftId: string, actor: string): Promise<void> {
  const draft = await prisma.invoiceDraft.findFirst({ where: { id: draftId, organisationId: orgId } });
  if (!draft) return;
  const { count } = await prisma.invoiceDraft.updateMany({
    where: { id: draftId, status: { in: PENDING } },
    data: {
      status: 'ECARTEE', decidedAt: new Date(), decidedBy: actor, claimedAt: null, read: Prisma.DbNull, readBy: null, readError: null,
      filePath: '', originalName: '', senderEmail: null, suggestedClientEmail: null,
    },
  });
  if (count === 0) return;
  await rm(draft.filePath, { force: true });
  await recordAudit(orgId, actor, 'FACTURE_ECARTEE', { draftId });
}
