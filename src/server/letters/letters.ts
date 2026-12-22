import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { renderTemplate } from '@/domain/compose';
import { todayParis } from '@/domain/dates';
import { letterBody, letterLines, parseAddress, postalAddress, type PostalAddress } from '@/domain/letter';
import { MissingRateError } from '@/domain/penalties';
import { BLOCK_LABELS, type BlockReason } from '@/domain/reminder-rules';
import type { Cents } from '@/domain/types';
import type { Letter, LetterStatus } from '@/generated/prisma/client';
import { recordAudit } from '@/server/audit';
import { findBoss } from '@/server/boss';
import { prisma } from '@/server/db';
import { SIGN_OFF, appUrl, send } from '@/server/debtor/notify';
import { withInvoiceLock } from '@/server/lock';
import type { MailTransport } from '@/server/mail/transport';
import { summaryPdf } from '@/server/procedure/summary-pdf';
import { blockFor, chargesFor, loadInvoiceState, outstandingOf, totalPaid } from '@/server/reminders/state';
import { getRates } from '@/server/repos/rates';
import { ensureScenario } from '@/server/repos/scenarios';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { contentMatches, saveBytes } from '@/server/storage';
import { LetterRefusedError, mysendingbox, type LetterProvider, type LetterState } from './mysendingbox';

export type MakeLetters = (key: string) => LetterProvider;

const ACTOR = 'courrier';
const HOUR_MS = 60 * 60 * 1000;
const contextOf = (orgId: string) => `courrier:${orgId}`;
/** Ces arrêts ne concernent que les relances automatiques : le dirigeant peut tout de même écrire. */
const ALLOWED_BLOCKS: BlockReason[] = ['PAUSE', 'RELANCES_INACTIVES', 'SANS_EMAIL'];
/** La clé d'idempotence du prestataire vaut 24 h : au-delà, un nouvel essai pourrait poster deux lettres. */
const RETRY_HOURS = 20;
const CHECK_ACCOUNT = 'Vérifiez votre compte MySendingBox avant de recommencer.';
const CHECK_EVERY_MS = 3 * HOUR_MS;
const FOLLOW_DAYS = 60;

/** Enregistre la clé MySendingBox après l'avoir essayée. Renvoie l'erreur à afficher, ou null. */
export async function connectLetters(orgId: string, key: string, actor: string, make: MakeLetters = mysendingbox): Promise<string | null> {
  if (!/^\S{10,300}$/.test(key)) return "Cette clé n'est pas complète : copiez-la en entier depuis MySendingBox.";
  try {
    await make(key).price(2);
  } catch (e) {
    return e instanceof LetterRefusedError ? e.message : "MySendingBox n'a pas répondu : réessayez dans quelques minutes.";
  }
  await prisma.organisation.update({ where: { id: orgId }, data: { letterKeyEnc: encryptSecret(key, contextOf(orgId)) } });
  await recordAudit(orgId, actor, 'courrier.connecte', { essai: key.startsWith('test_') });
  return null;
}

export async function disconnectLetters(orgId: string, actor: string): Promise<void> {
  await prisma.organisation.update({ where: { id: orgId }, data: { letterKeyEnc: null } });
  await recordAudit(orgId, actor, 'courrier.deconnecte', {});
}

export type LetterDraft =
  | { ok: false; reason: string; fix: 'CLIENT' | 'ENTREPRISE' | 'IBAN' | null }
  | { ok: true; to: PostalAddress; from: PostalAddress; lines: string[]; pdf: Uint8Array; pages: number; claimed: Cents; /** Reconnaît la lettre affichée. */ digest: string };

const no = (reason: string, fix: 'CLIENT' | 'ENTREPRISE' | 'IBAN' | null = null) => ({ ok: false as const, reason, fix });

/** Prépare la mise en demeure à poster, ou explique ce qui l'empêche. */
export async function draftLetter(orgId: string, invoiceId: string, now = new Date()): Promise<LetterDraft> {
  const s = await loadInvoiceState(invoiceId);
  if (!s || s.organisationId !== orgId) throw new Error('Facture introuvable');
  const today = todayParis(now);
  if (outstandingOf(s) <= 0) return no(BLOCK_LABELS.SOLDEE);
  if (s.dueDate >= today) return no("Cette facture n'est pas encore en retard.");
  // Un acompte n'empêche pas d'écrire, mais il ne doit pas masquer un litige, un échéancier ou une procédure.
  const block = blockFor({ ...s, remindersResumedPaid: totalPaid(s) });
  if (block && !ALLOWED_BLOCKS.includes(block)) return no(BLOCK_LABELS[block]);
  const org = s.organisation;
  if (!org.iban) return no("Indiquez votre IBAN dans les réglages : la lettre dit où payer.", 'IBAN');
  const from = parseAddress(org.name, org.address);
  if (!from) return no("L'adresse de votre entreprise est incomplète. Écrivez-la ainsi : 12 rue des Lilas, 35000 Rennes.", 'ENTREPRISE');
  const to = postalAddress({ ...s.client });
  if (!to) return no("L'adresse postale de votre client est absente ou incomplète.", 'CLIENT');
  let charges;
  try {
    charges = chargesFor(s, 'MISE_EN_DEMEURE', today, await getRates());
  } catch (e) {
    if (e instanceof MissingRateError) return no(BLOCK_LABELS.TAUX_MANQUANT);
    throw e;
  }
  const step = (await ensureScenario(orgId)).steps.find((x) => x.kind === 'MISE_EN_DEMEURE')!;
  const vars = { client: s.client.name, entreprise: org.name, facture: s.number };
  const reminded = await prisma.message.count({ where: { invoiceId, status: 'ENVOYE', kind: { in: ['CONSTAT', 'RELANCE', 'RELANCE_FERME', 'MISE_EN_DEMEURE'] } } });
  const lines = letterLines(
    {
      subject: '', body: letterBody(renderTemplate(step.bodyTemplate, vars), reminded > 0), asOf: today, charges, commercialDebtor: s.client.commercant === 'OUI',
      invoice: { number: s.number, issueDate: s.issueDate, dueDate: s.dueDate, outstanding: outstandingOf(s) },
      org: { name: org.name, siren: org.siren, address: org.address, iban: org.iban, bic: org.bic, signature: org.signature },
    },
    to,
  );
  const pdf = new Uint8Array(await summaryPdf(lines));
  // Une page d'adresse est ajoutée par le prestataire, et facturée.
  const pages = (await PDFDocument.load(pdf)).getPageCount() + 1;
  const digest = createHash('sha256').update(JSON.stringify([to, from, lines])).digest('hex');
  return { ok: true, to, from, lines, pdf, pages, claimed: charges?.totalDue ?? outstandingOf(s), digest };
}

async function providerOf(orgId: string, make: MakeLetters): Promise<LetterProvider | null> {
  const { letterKeyEnc } = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId }, select: { letterKeyEnc: true } });
  return letterKeyEnc ? make(decryptSecret(letterKeyEnc, contextOf(orgId))) : null;
}

/** Prix demandé par le prestataire, null sans clé. */
export async function letterQuote(orgId: string, pages: number, make: MakeLetters = mysendingbox): Promise<{ price: Cents; test: boolean } | null> {
  const p = await providerOf(orgId, make);
  return p ? { price: await p.price(pages), test: p.test } : null;
}

const ACTIVE: LetterStatus[] = ['ENVOI_EN_COURS', 'TRANSMIS', 'DEPOSE', 'DISTRIBUE'];
export const activeLetter = (invoiceId: string) => prisma.letter.findFirst({ where: { invoiceId, test: false, status: { in: ACTIVE } } });

/** Ce que le dirigeant a lu avant de confirmer. */
export interface ShownLetter {
  price: Cents;
  test: boolean;
  digest: string;
}

/** Poste la mise en demeure telle que le dirigeant l'a lue et acceptée. Renvoie l'erreur à afficher, ou null. */
export async function sendLetter(
  orgId: string, invoiceId: string, o: { shown: ShownLetter; actor: string; now?: Date; make?: MakeLetters },
): Promise<string | null> {
  const now = o.now ?? new Date();
  const provider = await providerOf(orgId, o.make ?? mysendingbox);
  if (!provider) return "Connectez d'abord MySendingBox dans les réglages.";
  if (provider.test !== o.shown.test) return "Votre clé MySendingBox a changé : rien n'est parti. Relisez cette page et confirmez de nouveau.";
  return withInvoiceLock(invoiceId, async () => {
    const draft = await draftLetter(orgId, invoiceId, now);
    if (!draft.ok) return draft.reason;
    if (draft.digest !== o.shown.digest) return "La lettre a changé depuis son affichage : rien n'est parti. Relisez-la et confirmez de nouveau.";
    if (await activeLetter(invoiceId)) return 'Un recommandé est déjà parti pour cette facture.';
    if (!provider.test) {
      let price: Cents;
      try {
        price = await provider.price(draft.pages);
      } catch (e) {
        return e instanceof LetterRefusedError ? e.message : "MySendingBox n'a pas répondu : rien n'est parti, réessayez.";
      }
      if (price > o.shown.price) return "Le prix vient de changer : rien n'est parti. Vérifiez-le et confirmez de nouveau.";
    }
    const { number } = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { number: true } });
    const file = await saveBytes(orgId, `mise-en-demeure-${number}.pdf`, draft.pdf);
    const letter = await prisma.letter.create({
      data: {
        organisationId: orgId, invoiceId, test: provider.test, pdfPath: file.path, claimed: draft.claimed, createdBy: o.actor, createdAt: now,
        recipient: JSON.stringify({ to: draft.to, from: draft.from }),
      },
    });
    await recordAudit(orgId, o.actor, 'courrier.commande', { lettre: letter.id, invoiceId, essai: provider.test });
    return post(letter, provider, now);
  });
}

/** Transmet la lettre au prestataire ; à répéter sans risque avec la même clé pendant 24 h. */
async function post(letter: Letter, provider: LetterProvider, now: Date, again = false): Promise<string | null> {
  try {
    const { to, from } = JSON.parse(letter.recipient) as { to: PostalAddress; from: PostalAddress };
    const r = await provider.send({ key: letter.id, to, from, pdf: await readFile(letter.pdfPath), description: `Créancia ${letter.id}` });
    await prisma.letter.update({ where: { id: letter.id }, data: { status: 'TRANSMIS', providerId: r.id, trackingNumber: r.trackingNumber, sentAt: now, error: null } });
    return null;
  } catch (e) {
    if (e instanceof LetterRefusedError) {
      // Au second essai, le refus ne dit rien du premier, resté sans réponse : la lettre est peut-être partie.
      const error = again ? `${e.message} Le premier essai est resté sans réponse. ${CHECK_ACCOUNT}` : e.message;
      await prisma.letter.update({ where: { id: letter.id }, data: { status: 'ECHEC', error, closedAt: now } });
      return error;
    }
    await prisma.letter.update({ where: { id: letter.id }, data: { error: 'MySendingBox n’a pas encore confirmé : nouvel essai automatique dans l’heure, sans risque de double envoi.' } });
    return null;
  }
}

/** Suit les recommandés en cours et range leurs preuves dans le dossier de la facture. */
export async function followLetters(now: Date, transport: MailTransport, make: MakeLetters = mysendingbox): Promise<void> {
  const open = await prisma.letter.findMany({
    where: { closedAt: null, OR: [{ checkedAt: null }, { checkedAt: { lt: new Date(now.getTime() - CHECK_EVERY_MS) } }] }, orderBy: { createdAt: 'asc' },
  });
  for (const letter of open) {
    try {
      const provider = await providerOf(letter.organisationId, make);
      if (!provider || provider.test !== letter.test) continue;
      if (letter.providerId) await follow(letter, await provider.get(letter.providerId), provider, now, transport);
      else await withInvoiceLock(letter.invoiceId, () => retry(letter.id, provider, now, transport));
    } catch (e) {
      console.error('[courrier]', letter.id, (e as Error).message);
    }
  }
}

async function retry(letterId: string, provider: LetterProvider, now: Date, transport: MailTransport) {
  const letter = await prisma.letter.findUniqueOrThrow({ where: { id: letterId } });
  if (letter.providerId || letter.closedAt) return;
  if (now.getTime() - letter.createdAt.getTime() < RETRY_HOURS * HOUR_MS) {
    const refused = await post(letter, provider, now, true);
    if (refused) await tell(letter, 'ECHEC', transport, refused);
    return;
  }
  const error = `MySendingBox n’a jamais confirmé cet envoi. ${CHECK_ACCOUNT}`;
  await prisma.letter.update({ where: { id: letter.id }, data: { status: 'ECHEC', closedAt: now, error } });
  await tell(letter, 'ECHEC', transport, error);
}

const RETURN_REASONS: Record<string, string> = {
  accessOrAddressIssue: "adresse introuvable ou inaccessible", unknownRecipientAtAddress: "destinataire inconnu à l'adresse", mailRefusedByRecipient: 'lettre refusée par le destinataire', notClaimedAfterNotice: 'lettre non réclamée au bureau de poste',
};

export function letterStatus(events: string[]): LetterStatus {
  const has = (...names: string[]) => names.some((n) => events.includes(`letter.${n}`));
  if (has('returned_to_sender', 'return_to_sender_proof')) return 'RETOURNE';
  if (has('distributed', 'delivery_proof')) return 'DISTRIBUE';
  if (has('error', 'lost', 'canceled', 'wrong_address')) return 'ECHEC';
  if (has('filing_proof', 'sent', 'in_transit', 'waiting_to_be_withdrawn')) return 'DEPOSE';
  return 'TRANSMIS';
}

async function follow(letter: Letter, state: LetterState, provider: LetterProvider, now: Date, transport: MailTransport) {
  const status = letterStatus(state.events);
  const file = async (name: string, load: () => Promise<Uint8Array>) => {
    // Un essai ne vaut pas preuve : rien ne rejoint le dossier.
    if (letter.test) return;
    const bytes = await load();
    if (!contentMatches('.pdf', bytes)) throw new Error('Preuve illisible');
    const saved = await saveBytes(letter.organisationId, name, bytes);
    await prisma.proofPiece.create({ data: { invoiceId: letter.invoiceId, type: 'MISE_EN_DEMEURE', filePath: saved.path, originalName: name, source: 'COURRIER' } });
  };
  // Le changement d'état d'abord : une preuve impossible à télécharger ne doit pas le masquer.
  const over = status === 'ECHEC' || now.getTime() - letter.createdAt.getTime() > FOLLOW_DAYS * 24 * HOUR_MS;
  await prisma.letter.update({
    where: { id: letter.id },
    data: {
      status, trackingNumber: state.trackingNumber ?? letter.trackingNumber, checkedAt: now, closedAt: over ? now : null,
      error: status === 'RETOURNE' ? `Retournée : ${RETURN_REASONS[state.returnReason ?? ''] ?? 'motif non communiqué'}.` : status === 'ECHEC' ? "La Poste ou MySendingBox n'a pas pu l'acheminer : voir votre compte MySendingBox." : null,
    },
  });
  if (status !== letter.status && ['DISTRIBUE', 'RETOURNE', 'ECHEC'].includes(status)) {
    await recordAudit(letter.organisationId, ACTOR, `courrier.${status.toLowerCase()}`, { lettre: letter.id, invoiceId: letter.invoiceId });
    await tell(letter, status, transport);
  }
  if (state.filingProofUrl && !letter.filingProof) {
    await file(`recommande-depot-${letter.id}.pdf`, () => provider.download(state.filingProofUrl!));
    await file(`recommande-lettre-${letter.id}.pdf`, async () => readFile(letter.pdfPath));
    await prisma.letter.update({ where: { id: letter.id }, data: { filingProof: true } });
  }
  if (state.receiptProofUrl && !letter.receiptProof) {
    await file(`recommande-avis-de-reception-${letter.id}.pdf`, () => provider.download(state.receiptProofUrl!));
    await prisma.letter.update({ where: { id: letter.id }, data: { receiptProof: true, ...(state.filingProofUrl ? { closedAt: now } : {}) } });
  }
}

async function tell(letter: Letter, status: LetterStatus, transport: MailTransport, detail?: string): Promise<void> {
  const [boss, invoice] = await Promise.all([
    findBoss(letter.organisationId), prisma.invoice.findUniqueOrThrow({ where: { id: letter.invoiceId }, include: { client: true } }),
  ]);
  if (!boss) return;
  const what = status === 'DISTRIBUE' ? 'a été distribué' : status === 'RETOURNE' ? 'est revenu sans avoir été remis' : detail ? "n'est pas confirmé" : "n'a pas pu être acheminé";
  try {
    await send(transport, boss.email, 'Créancia', `Recommandé à ${invoice.client.name} : ${status === 'DISTRIBUE' ? 'distribué' : status === 'RETOURNE' ? 'retourné' : 'échec'}`, [
      'Bonjour,', `Votre recommandé pour la facture ${invoice.number} ${what}${letter.test ? ' (essai, rien n’a été posté)' : ''}.`,
      ...(detail ? [detail] : []),
      `Voir la facture : ${appUrl(`/factures/${invoice.id}`)}`, SIGN_OFF,
    ]);
  } catch (e) {
    await recordAudit(letter.organisationId, ACTOR, 'notification.echec', { quoi: 'courrier', erreur: (e as Error).message });
  }
}

export const LETTER_LABELS: Record<LetterStatus, string> = {
  ENVOI_EN_COURS: 'Envoi en cours', TRANSMIS: 'Transmis au prestataire', DEPOSE: 'Déposé à La Poste', DISTRIBUE: 'Distribué', RETOURNE: 'Retourné', ECHEC: 'Échec',
};
