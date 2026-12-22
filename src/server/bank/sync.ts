import { createHash } from 'node:crypto';
import { addDays, daysBetween, todayParis } from '@/domain/dates';
import { matchCredit } from '@/domain/bank-match';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import type { Cents, ISODate } from '@/domain/types';
import { Prisma, type Payment } from '@/generated/prisma/client';
import { recordAudit } from '@/server/audit';
import { findBoss } from '@/server/boss';
import { prisma } from '@/server/db';
import { appUrl, notifyBossPayment, notifyBossTransfers } from '@/server/debtor/notify';
import { withInvoiceLock } from '@/server/lock';
import { getTransport, type MailTransport } from '@/server/mail/transport';
import { cancelPendingMessages } from '@/server/payments/pending';
import type { BankCredit, BankProvider } from './provider';

const ACTOR = 'banque';
/** Relu à chaque passage : un virement peut arriver avant que sa facture soit suivie. */
const DAYS_READ = 45;
/** Écart toléré entre un paiement noté à la main et le virement qui lui correspond. */
const SAME_PAYMENT_DAYS = 15;

/** Adresse où l'entreprise donne son accord à sa banque. */
export async function startBankConnection(orgId: string, email: string, provider: BankProvider): Promise<string> {
  let link = await prisma.bankLink.findUnique({ where: { organisationId: orgId } });
  if (!link) {
    // Référence unique : après une déconnexion, l'ancien espace peut être encore en cours d'effacement.
    const providerUserId = await provider.createUser(`${orgId}-${Date.now()}`);
    link = await prisma.bankLink.create({ data: { organisationId: orgId, providerUserId } });
  }
  return provider.connectUrl(link.providerUserId, { email, callbackUrl: appUrl('/reglages/banque/retour'), reconnectItem: link.reconnectItem });
}

/** Au retour du prestataire : on relit l'état réel plutôt que de croire l'adresse de retour. */
export async function finishBankConnection(orgId: string, actor: string, provider: BankProvider, now = new Date()): Promise<boolean> {
  const link = await prisma.bankLink.findUnique({ where: { organisationId: orgId } });
  if (!link) return false;
  const state = await provider.state(link.providerUserId);
  if (state.empty) return false;
  await prisma.bankLink.update({ where: { organisationId: orgId }, data: { reconnectItem: state.reconnectItem, alertedOn: null, error: null } });
  const { count } = await prisma.bankLink.updateMany({ where: { organisationId: orgId, connectedAt: null }, data: { connectedAt: now } });
  if (count) await recordAudit(orgId, actor, 'banque.connectee', {});
  return !state.reconnectItem;
}

/** Efface la connexion et les données chez le prestataire. Les paiements enregistrés restent. */
export async function disconnectBank(orgId: string, actor: string, provider: BankProvider): Promise<void> {
  const link = await prisma.bankLink.findUnique({ where: { organisationId: orgId } });
  if (!link) return;
  await provider.deleteUser(link.providerUserId);
  await prisma.$transaction([
    // Les virements écartés n'ont plus de libellé : leur empreinte évite de reposer la question à la reconnexion.
    prisma.bankTransaction.deleteMany({ where: { organisationId: orgId, status: 'A_CONFIRMER' } }),
    prisma.bankLink.delete({ where: { organisationId: orgId } }),
  ]);
  await recordAudit(orgId, actor, 'banque.deconnectee', {});
}

export async function syncBanks(provider: BankProvider, now: Date, transport: MailTransport = getTransport()): Promise<{ synced: number; failed: number }> {
  const report = { synced: 0, failed: 0 };
  for (const link of await prisma.bankLink.findMany({ where: { connectedAt: { not: null } } })) {
    try {
      await syncBank(link.organisationId, link.providerUserId, provider, now, transport);
      report.synced++;
    } catch (e) {
      console.error('[banque]', link.organisationId, (e as Error).message);
      await prisma.bankLink.updateMany({ where: { organisationId: link.organisationId }, data: { error: (e as Error).message.slice(0, 300) } });
      report.failed++;
    }
  }
  return report;
}

async function syncBank(orgId: string, providerUserId: string, provider: BankProvider, now: Date, transport: MailTransport): Promise<void> {
  const state = await provider.state(providerUserId);
  const { credits, removed } = await provider.credits(providerUserId, addDays(todayParis(now), -DAYS_READ));
  for (const id of removed) await withdraw(orgId, id);
  const toConfirm: BankCredit[] = [];
  const batch = new Set(credits.map((c) => c.id));
  for (const c of credits) if ((await receiveCredit(orgId, c, transport, batch)) === 'A_CONFIRMER') toConfirm.push(c);
  // Fraîcheur réelle : la date à laquelle la banque a été relue, pas celle de notre appel.
  const syncedAt = state.refreshedAt && new Date(Math.min(state.refreshedAt.getTime(), now.getTime()));
  await prisma.bankLink.updateMany({
    where: { organisationId: orgId, providerUserId }, data: { reconnectItem: state.reconnectItem, error: null, ...(syncedAt ? { syncedAt } : {}) },
  });
  if (toConfirm.length) {
    const boss = await findBoss(orgId);
    if (!boss) return;
    try {
      await notifyBossTransfers(transport, boss.email, toConfirm);
    } catch (e) {
      // Le virement reste affiché sur l'accueil, et ses relances attendent.
      await recordAudit(orgId, ACTOR, 'notification.echec', { quoi: 'banque.a_confirmer', erreur: (e as Error).message });
    }
  }
}

export type CreditOutcome = 'DEJA_VU' | 'SANS_RAPPORT' | 'RATTACHE' | 'A_CONFIRMER';

/** Ce qui reste d'un libellé écarté : de quoi le reconnaître, sans pouvoir le lire. */
const fingerprint = (orgId: string, label: string) => `empreinte:${createHash('sha256').update(`${orgId}:${label}`).digest('hex')}`;

/**
 * Traite un virement reçu, une seule fois. Seuls ceux qui concernent une facture suivie sont enregistrés.
 * `batch` : identifiants de la lecture en cours.
 */
export async function receiveCredit(orgId: string, c: BankCredit, transport: MailTransport, batch: ReadonlySet<string> = new Set([c.id])): Promise<CreditOutcome> {
  if (await prisma.bankTransaction.count({ where: { organisationId: orgId, externalId: c.id } })) return 'DEJA_VU';
  const twins = await prisma.bankTransaction.findMany({
    where: { organisationId: orgId, date: c.date, amount: c.amount, label: { in: [c.label, fingerprint(orgId, c.label)] } }, select: { id: true, externalId: true },
  });
  const renamed = twins.find((t) => !batch.has(t.externalId));
  if (renamed) {
    // Banque reconnectée : le même virement revient sous un nouvel identifiant.
    await prisma.bankTransaction.update({ where: { id: renamed.id }, data: { externalId: c.id } });
    return 'DEJA_VU';
  }
  const invoices = await prisma.invoice.findMany({ where: { organisationId: orgId, issueDate: { lte: c.date } }, include: { payments: true, client: true } });
  const match = matchCredit(
    c,
    invoices.map((i) => ({ id: i.id, number: i.number, clientName: i.client.name, issueDate: i.issueDate, outstanding: Math.max(0, i.amountTtc - i.payments.reduce((n, p) => n + p.amount, 0)) })),
  );
  if (!match) return 'SANS_RAPPORT';
  const candidates = match.kind === 'AUTO' ? match.allocations.map((a) => a.invoiceId) : match.candidates;
  let tx;
  try {
    // Toujours « à confirmer » d'abord : si la suite est interrompue, les relances attendent au lieu de partir à tort.
    tx = await prisma.bankTransaction.create({
      data: { organisationId: orgId, externalId: c.id, date: c.date, amount: c.amount, label: c.label, status: 'A_CONFIRMER', candidates: { connect: candidates.map((id) => ({ id })) } },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'DEJA_VU';
    throw e;
  }
  // Deux écritures identiques le même jour : deux virements, ou un compte connecté deux fois. On demande.
  if (match.kind === 'DEMANDER' || twins.length) {
    await recordAudit(orgId, ACTOR, 'banque.a_confirmer', { virement: tx.id, factures: candidates });
    return 'A_CONFIRMER';
  }
  for (const a of match.allocations) {
    const outcome = await allocate(orgId, tx.id, a.invoiceId, a.amount, ACTOR, false);
    if (outcome === 'AMBIGU') return 'A_CONFIRMER';
    if (outcome === 'NOTE') await tellPayment(orgId, a.invoiceId, a.amount, transport);
  }
  await close(tx.id, 'RATTACHE', ACTOR);
  return 'RATTACHE';
}

/**
 * Note le paiement sur la facture, sauf s'il l'est déjà (à la main, par un fichier ou par le logiciel de facturation).
 * `sure` : l'entreprise a elle-même désigné la facture.
 */
async function allocate(orgId: string, txId: string, invoiceId: string, amount: Cents, actor: string, sure: boolean): Promise<'NOTE' | 'DEJA_NOTE' | 'AMBIGU'> {
  return withInvoiceLock(invoiceId, async () => {
    let paid = 0;
    const outcome = await prisma.$transaction(async (db) => {
      // Le verrou de la facture ne suffit pas : le même virement peut être attribué à deux factures en même temps.
      await db.$queryRaw`SELECT id FROM "BankTransaction" WHERE id = ${txId} FOR UPDATE`;
      const tx = await db.bankTransaction.findUniqueOrThrow({ where: { id: txId }, include: { payments: true } });
      const left = Math.min(amount, tx.amount - tx.payments.reduce((n, p) => n + p.amount, 0));
      if (left <= 0) return 'DEJA_NOTE' as const;
      const invoice = await db.invoice.findFirstOrThrow({ where: { id: invoiceId, organisationId: orgId }, include: { payments: true } });
      const others = invoice.payments.filter(unlinked);
      const same = others.find((p) => p.amount === left && samePayment(p, tx.date));
      const outstanding = invoice.amountTtc - invoice.payments.reduce((n, p) => n + p.amount, 0);
      const answered = () => db.bankTransaction.update({ where: { id: txId }, data: { candidates: { disconnect: { id: invoiceId } } } });
      if (same || outstanding <= 0) {
        if (same) await db.payment.update({ where: { id: same.id }, data: { bankTransactionId: txId } });
        await answered();
        return 'DEJA_NOTE' as const;
      }
      // Un autre montant noté depuis le virement peut le contenir : on ne l'ajoute pas sans demander.
      if (!sure && (left > outstanding || others.some((p) => notedSince(p, tx.date)))) return 'AMBIGU' as const;
      paid = Math.min(left, outstanding);
      await db.payment.create({ data: { invoiceId, date: tx.date, amount: paid, source: 'BANQUE', bankTransactionId: txId, externalId: `banque:${txId}:${invoiceId}` } });
      await cancelPendingMessages(invoiceId, BLOCK_LABELS.PAIEMENT_RECU, db);
      await answered();
      return 'NOTE' as const;
    });
    if (outcome === 'NOTE') await recordAudit(orgId, actor, 'banque.paiement', { invoiceId, virement: txId, montant: paid });
    return outcome;
  });
}

type Noted = Pick<Payment, 'date' | 'recordedAt' | 'source' | 'bankTransactionId'>;
/** Paiement appris autrement que par la banque, et pas encore relié à un virement. */
const unlinked = (p: Noted) => !p.bankTransactionId && ['MANUEL', 'IMPORT', 'FACTURATION'].includes(p.source);
const notedSince = (p: Noted, day: ISODate) => todayParis(p.recordedAt) >= day;
/** À montant égal : dates proches, ou noté après le virement avec une date plus ancienne (un import le date de l'échéance). */
const samePayment = (p: Noted, day: ISODate) => Math.abs(daysBetween(p.date, day)) <= SAME_PAYMENT_DAYS || (p.date <= day && notedSince(p, day));

async function close(txId: string, status: 'RATTACHE' | 'IGNORE', actor: string) {
  const tx = await prisma.bankTransaction.findUniqueOrThrow({ where: { id: txId } });
  // Un virement sans rapport avec une facture ne garde pas son libellé.
  const label = status === 'IGNORE' ? { label: fingerprint(tx.organisationId, tx.label) } : {};
  await prisma.bankTransaction.update({ where: { id: txId }, data: { ...label, status, candidates: { set: [] }, decidedAt: new Date(), decidedBy: actor } });
}

const openTransfer = (orgId: string, txId: string) =>
  prisma.bankTransaction.findFirst({ where: { id: txId, organisationId: orgId, status: 'A_CONFIRMER' }, include: { payments: true, candidates: true } });

/** L'entreprise désigne la facture payée. Le reste du virement est proposé aux autres factures possibles. */
export async function confirmTransfer(orgId: string, txId: string, invoiceId: string, actor: string): Promise<'NOTE' | 'DEJA_NOTE' | null> {
  const tx = await openTransfer(orgId, txId);
  if (!tx || !tx.candidates.some((c) => c.id === invoiceId)) return null;
  const left = tx.amount - tx.payments.reduce((n, p) => n + p.amount, 0);
  const outcome = left > 0 ? await allocate(orgId, txId, invoiceId, left, actor, true) : 'DEJA_NOTE';
  const after = await openTransfer(orgId, txId);
  if (after && (!after.candidates.length || after.payments.reduce((n, p) => n + p.amount, 0) >= after.amount)) await close(txId, 'RATTACHE', actor);
  return outcome === 'AMBIGU' ? null : outcome;
}

/** Aucune (autre) facture n'est concernée : les relances reprennent, la question ne sera plus posée. */
export async function dismissTransfer(orgId: string, txId: string, actor: string): Promise<void> {
  const tx = await openTransfer(orgId, txId);
  if (!tx) return;
  await close(txId, tx.payments.length ? 'RATTACHE' : 'IGNORE', actor);
  await recordAudit(orgId, actor, 'banque.ecarte', { virement: txId });
}

/** Paiement rattaché à tort : il est retiré de la facture et son virement ne sera plus proposé. */
export async function detachPayment(orgId: string, paymentId: string, actor: string): Promise<void> {
  const p = await prisma.payment.findFirst({ where: { id: paymentId, source: 'BANQUE', invoice: { organisationId: orgId } } });
  if (!p) return;
  await withInvoiceLock(p.invoiceId, () => prisma.payment.deleteMany({ where: { id: p.id } }));
  if (p.bankTransactionId && !(await prisma.payment.count({ where: { bankTransactionId: p.bankTransactionId } }))) await close(p.bankTransactionId, 'IGNORE', actor);
  await recordAudit(orgId, actor, 'banque.paiement_retire', { invoiceId: p.invoiceId, virement: p.bankTransactionId, montant: p.amount });
}

/** Virements à confirmer, avec le reste à rattacher et les factures encore dues. */
export async function listTransfers(orgId: string) {
  const rows = await prisma.bankTransaction.findMany({
    where: { organisationId: orgId, status: 'A_CONFIRMER' }, orderBy: { date: 'asc' },
    include: { payments: true, candidates: { include: { client: true, payments: true }, orderBy: { dueDate: 'asc' } } },
  });
  return rows.map((t) => ({
    id: t.id, date: t.date, label: t.label, amount: t.amount, left: t.amount - t.payments.reduce((n, p) => n + p.amount, 0),
    candidates: t.candidates
      .map((i) => ({
        id: i.id, number: i.number, clientName: i.client.name, outstanding: i.amountTtc - i.payments.reduce((n, p) => n + p.amount, 0),
        /** Déjà noté sur cette facture depuis ce virement : c'est peut-être le même argent. */
        noted: i.payments.filter((p) => unlinked(p) && notedSince(p, t.date)).reduce((n, p) => n + p.amount, 0),
      }))
      .filter((i) => i.outstanding > 0),
  }));
}

/** Écriture retirée par la banque (provisoire, rejetée ou en double) : le paiement qu'elle avait créé disparaît avec elle. */
async function withdraw(orgId: string, externalId: string): Promise<void> {
  const tx = await prisma.bankTransaction.findUnique({ where: { organisationId_externalId: { organisationId: orgId, externalId } }, include: { payments: true } });
  if (!tx) return;
  for (const p of tx.payments.filter((x) => x.source === 'BANQUE')) await withInvoiceLock(p.invoiceId, () => prisma.payment.deleteMany({ where: { id: p.id } }));
  await prisma.bankTransaction.delete({ where: { id: tx.id } });
  await recordAudit(orgId, ACTOR, 'banque.ecriture_retiree', { virement: tx.id, factures: tx.payments.map((p) => p.invoiceId) });
}

async function tellPayment(orgId: string, invoiceId: string, amount: Cents, transport: MailTransport): Promise<void> {
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId }, include: { client: true, procedures: { where: { status: { notIn: ['REGLEE', 'ABANDONNEE'] } } } },
  });
  const boss = await findBoss(orgId);
  if (!boss) return;
  try {
    await notifyBossPayment(transport, boss.email, {
      clientName: invoice.client.name, invoiceId, invoiceNumber: invoice.number, amount, procedureOpen: invoice.procedures.length > 0, means: 'par virement',
    });
  } catch (e) {
    await recordAudit(orgId, ACTOR, 'notification.echec', { quoi: 'banque.paiement', erreur: (e as Error).message });
  }
}
