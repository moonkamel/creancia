import { addDays, addYears, todayParis } from '@/domain/dates';
import { invoiceDataError } from '@/domain/invoice-rules';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import type { Cents, ISODate } from '@/domain/types';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { withInvoiceLock } from '@/server/lock';
import { cancelPendingMessages } from '@/server/payments/pending';
import { upsertInvoiceTx } from '@/server/repos/invoices';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { pennylane } from './pennylane';
import { InvoicingAccessError, type ExternalCustomer, type ExternalInvoice, type InvoicingProvider } from './provider';

const ACTOR = 'facturation';
const contextOf = (orgId: string) => `facturation:${orgId}`;
/** Au-delà de la prescription, une facture ne se réclame plus. */
const YEARS_READ = 5;

export interface SyncResult {
  created: number;
  paid: number;
  /** Factures dues mais inutilisables (dates ou montant incohérents, client illisible). */
  skipped: number;
}

/**
 * Enregistre le jeton après avoir vérifié qu'il fonctionne. Renvoie l'erreur à afficher, ou null.
 * Le jeton n'est jamais réaffiché ni journalisé.
 */
export async function connectInvoicing(orgId: string, token: string, actor: string, provider: InvoicingProvider = pennylane(token)): Promise<string | null> {
  if (!/^\S{10,4000}$/.test(token)) return "Ce jeton n'est pas complet : copiez-le en entier depuis Pennylane.";
  try {
    await provider.check();
  } catch (e) {
    return e instanceof InvoicingAccessError ? e.message : "Pennylane n'a pas répondu : réessayez dans quelques minutes.";
  }
  const data = { tokenEnc: encryptSecret(token, contextOf(orgId)), error: null, alertedOn: null, syncedAt: null, connectedAt: new Date() };
  await prisma.invoicingLink.upsert({ where: { organisationId: orgId }, create: { organisationId: orgId, ...data }, update: data });
  await recordAudit(orgId, actor, 'facturation.connectee', { logiciel: 'PENNYLANE' });
  return null;
}

/** Oublie le jeton. Les factures déjà importées restent. */
export async function disconnectInvoicing(orgId: string, actor: string): Promise<void> {
  const { count } = await prisma.invoicingLink.deleteMany({ where: { organisationId: orgId } });
  if (count) await recordAudit(orgId, actor, 'facturation.deconnectee', {});
}

/** Relit le logiciel de facturation d'une entreprise. Une erreur est enregistrée et rendue, jamais levée. */
export async function syncInvoicingOrg(orgId: string, now: Date, make: (token: string) => InvoicingProvider = pennylane): Promise<SyncResult | { error: string }> {
  const link = await prisma.invoicingLink.findUnique({ where: { organisationId: orgId } });
  if (!link) return { error: 'Aucun logiciel connecté.' };
  try {
    const provider = make(decryptSecret(link.tokenEnc, contextOf(orgId)));
    const today = todayParis(now);
    const result: SyncResult = { created: 0, paid: 0, skipped: 0 };
    const org = await prisma.organisation.findUniqueOrThrow({ where: { id: orgId }, select: { paymentTermsDays: true } });
    const cache = new Map<string, ExternalCustomer | null>();
    const customerOf = async (ref: string | null) => {
      if (!ref) return null;
      if (!cache.has(ref)) cache.set(ref, await provider.getCustomer(ref));
      return cache.get(ref)!;
    };
    for (const x of await provider.listInvoices(addYears(today, -YEARS_READ))) {
      const outcome = await applyInvoice(orgId, x, { dueDate: x.dueDate ?? addDays(x.issueDate, org.paymentTermsDays), today, customerOf });
      if (outcome) result[outcome]++;
    }
    // Le lien a pu être retiré ou remplacé pendant la lecture.
    await prisma.invoicingLink.updateMany({ where: { organisationId: orgId, tokenEnc: link.tokenEnc }, data: { syncedAt: now, error: null } });
    return result;
  } catch (e) {
    const error = e instanceof InvoicingAccessError ? e.message : 'La lecture de vos factures a échoué. Elle sera retentée dans l’heure.';
    console.error('[facturation]', orgId, (e as Error).message);
    await prisma.invoicingLink.updateMany({ where: { organisationId: orgId, tokenEnc: link.tokenEnc }, data: { error } });
    return { error };
  }
}

export async function syncInvoicing(now: Date, make?: (token: string) => InvoicingProvider): Promise<{ synced: number; failed: number }> {
  const report = { synced: 0, failed: 0 };
  for (const { organisationId } of await prisma.invoicingLink.findMany({ select: { organisationId: true } })) {
    const r = await syncInvoicingOrg(organisationId, now, make);
    if ('error' in r) report.failed++;
    else report.synced++;
  }
  return report;
}

interface Context {
  dueDate: ISODate;
  today: ISODate;
  customerOf: (ref: string | null) => Promise<ExternalCustomer | null>;
}

async function applyInvoice(orgId: string, x: ExternalInvoice, c: Context): Promise<keyof SyncResult | null> {
  const known =
    (await prisma.invoice.findFirst({ where: { organisationId: orgId, externalRef: x.ref }, include: { client: true } })) ??
    (await prisma.invoice.findFirst({ where: { organisationId: orgId, number: x.number, externalRef: null }, include: { client: true } }));
  if (!known && x.remaining <= 0) return null; // déjà réglée : rien à suivre
  const invalid = invoiceDataError({ issueDate: x.issueDate, dueDate: c.dueDate, amountTtc: x.amount });
  // Une facture suivie prend son règlement même si le reste de la fiche est incohérent.
  if (known && invalid) return (await updateInvoice(known.id, x, { ...c, dueDate: known.dueDate }, false)) ?? (x.remaining > 0 ? 'skipped' : null);
  if (invalid) return x.remaining > 0 ? 'skipped' : null;
  if (known) {
    if (x.remaining > 0 && !known.client.email) {
      const customer = await c.customerOf(x.customerRef);
      if (customer) await completeClient(known.clientId, customer);
    }
    return updateInvoice(known.id, x, c);
  }
  const customer = await c.customerOf(x.customerRef);
  if (!customer) return 'skipped';
  const client = await prisma.client.upsert({
    where: { organisationId_name: { organisationId: orgId, name: customer.name } },
    create: { organisationId: orgId, ...customer },
    update: {},
  });
  await completeClient(client.id, customer);
  const paid = x.amount - x.remaining;
  const id = await prisma.$transaction(async (tx) => {
    const { id } = await upsertInvoiceTx(tx, orgId, { number: x.number, clientName: customer.name, issueDate: x.issueDate, dueDate: c.dueDate, amountTtc: x.amount });
    await tx.invoice.update({ where: { id }, data: { externalRef: x.ref, externalPaid: paid } });
    // Facture recréée sous un autre identifiant, ou lue deux fois en même temps : seul ce qui manque est ajouté.
    const recorded = (await tx.payment.aggregate({ where: { invoiceId: id }, _sum: { amount: true } }))._sum.amount ?? 0;
    if (paid > recorded) await tx.payment.create({ data: { invoiceId: id, ...paymentOf(x, paid - recorded, c) } });
    return id;
  });
  await recordAudit(orgId, ACTOR, 'facturation.facture_importee', { invoiceId: id, numero: x.number });
  return 'created';
}

/** Sans date réelle de règlement, on ne réclame jamais de pénalités sur une somme peut-être payée à temps. */
const paymentOf = (x: ExternalInvoice, amount: Cents, c: Context) => ({
  amount, date: c.dueDate < c.today ? c.dueDate : c.today, source: x.state === 'AVOIR' ? 'AVOIR' : 'FACTURATION',
});

/** Complète ce qui manque sur la fiche du client ; ne remplace jamais ce que l'entreprise a saisi. */
async function completeClient(clientId: string, x: ExternalCustomer): Promise<void> {
  const client = await prisma.client.findUniqueOrThrow({ where: { id: clientId } });
  const address = client.street || client.postalCode || client.city ? {} : { street: x.street, postalCode: x.postalCode, city: x.city };
  const data = { siren: client.siren ?? x.siren, email: client.email ?? x.email, phone: client.phone ?? x.phone, ...address };
  await prisma.client.update({ where: { id: clientId }, data });
}

/**
 * Reporte ce qui a changé depuis la dernière lecture. Un même règlement peut arriver aussi par la banque, par Stripe
 * ou être noté à la main : le total payé devient le plus grand des deux totaux, jamais leur somme.
 */
async function updateInvoice(invoiceId: string, x: ExternalInvoice, c: Context, datesValid = true): Promise<keyof SyncResult | null> {
  const before = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { payments: true } });
  const externalPaid = x.amount - x.remaining;
  const facts = { externalRef: x.ref, amountTtc: x.amount, externalPaid, ...(datesValid ? { issueDate: x.issueDate, ...(x.dueDate ? { dueDate: x.dueDate } : {}) } : {}) };
  // Un virement retiré ici ne rend pas due une facture que le logiciel dit réglée : on regarde aussi le total noté.
  const covered = before.payments.reduce((n, p) => n + p.amount, 0) >= externalPaid;
  if (covered && Object.entries(facts).every(([k, v]) => before[k as keyof typeof facts] === v)) return null;
  return withInvoiceLock(invoiceId, async () => {
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { payments: true } });
    const recorded = invoice.payments.reduce((n, p) => n + p.amount, 0);
    const gap = externalPaid - recorded;
    // Le logiciel est revenu sur un règlement (rejet, erreur de saisie) : seuls les paiements venus de lui diminuent.
    let undo = Math.max(0, invoice.externalPaid - externalPaid);
    const own = invoice.payments.filter((p) => p.source === 'FACTURATION' || p.source === 'AVOIR').reverse();
    await prisma.$transaction([
      prisma.invoice.update({ where: { id: invoiceId }, data: facts }),
      ...(gap > 0
        ? [prisma.payment.create({ data: { invoiceId, ...paymentOf(x, gap, c) } }), cancelPendingMessages(invoiceId, BLOCK_LABELS.PAIEMENT_RECU)]
        : own.flatMap((p) => {
            const cut = Math.min(undo, p.amount);
            undo -= cut;
            if (!cut) return [];
            return cut === p.amount
              ? [prisma.payment.deleteMany({ where: { id: p.id } })]
              : [prisma.payment.updateMany({ where: { id: p.id }, data: { amount: p.amount - cut } })];
          })),
    ]);
    if (gap > 0 || invoice.externalPaid !== externalPaid) {
      await recordAudit(invoice.organisationId, ACTOR, 'facturation.reglement', { invoiceId, avant: invoice.externalPaid, apres: externalPaid, ajoute: Math.max(0, gap) });
    }
    return gap > 0 ? ('paid' as const) : null;
  });
}
