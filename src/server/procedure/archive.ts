import { BOSS_ORDER } from '@/server/boss';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { formatEuros } from '@/domain/compose';
import { todayParis } from '@/domain/dates';
import { DISPUTE_LABELS } from '@/domain/dispute';
import type { LateCharges } from '@/domain/penalties';
import { PROOF_LABELS, type ProofType } from '@/domain/proof';
import type { Procedure } from '@/domain/routing';
import { buildStatement, statementCsv } from '@/domain/statement';
import type { Cents, ISODate } from '@/domain/types';
import { prisma } from '@/server/db';
import { InvoiceBusyError } from '@/server/lock';
import { getInvoiceView } from '@/server/invoice-view';
import { summaryLines, summaryPdf } from './summary-pdf';

export interface DossierEntry {
  order: number;
  fileName: string;
  label: string;
  source: 'PIECE' | 'GENERE';
}

export interface SummaryData {
  asOf: ISODate;
  bailiff: { name: string; office: string } | null;
  creditor: { name: string; siren: string; address: string; email: string | null };
  debtor: { name: string; siren: string | null; email: string | null };
  invoice: { number: string; issueDate: ISODate; dueDate: ISODate; amountTtc: Cents };
  paid: Cents;
  outstanding: Cents;
  charges: LateCharges | null;
  chargesError: string | null;
  procedure: Procedure;
  timeline: Array<{ date: ISODate; label: string }>;
}

const TYPE_ORDER: ProofType[] = ['FACTURE', 'BON_COMMANDE', 'CGV', 'PREUVE_LIVRAISON', 'PREUVE_RECEPTION', 'RELANCE', 'MISE_EN_DEMEURE', 'AUTRE'];

function cleanName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  return base.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]/g, '_').slice(-100) || 'piece';
}

interface PieceLike {
  type: ProofType;
  originalName: string;
  createdAt: Date;
  disputeId: string | null;
}

/** Pièces retenues pour le dossier, dans l'ordre de l'archive (les pièces déposées par le débiteur pour un litige sont exclues). */
function orderedPieces<T extends PieceLike>(pieces: T[]): T[] {
  return pieces
    .filter((p) => !p.disputeId)
    .sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.createdAt.getTime() - b.createdAt.getTime());
}

/** Contenu de l'archive, sans lire les fichiers. */
export function planEntries(pieces: PieceLike[]): DossierEntry[] {
  const entries: DossierEntry[] = [
    { order: 0, fileName: '00-fiche-de-synthese.pdf', label: 'Fiche de synthèse', source: 'GENERE' },
    { order: 1, fileName: '01-decompte.csv', label: 'Décompte de la créance', source: 'GENERE' },
  ];
  orderedPieces(pieces).forEach((p, i) => {
    const order = i + 2;
    entries.push({
      order,
      fileName: `${String(order).padStart(2, '0')}-${p.type.toLowerCase().replace(/_/g, '-')}-${cleanName(p.originalName)}`,
      label: PROOF_LABELS[p.type],
      source: 'PIECE',
    });
  });
  return entries;
}

async function loadInvoice(orgId: string, invoiceId: string) {
  const inv = await prisma.invoice.findFirst({
    where: { id: invoiceId, organisationId: orgId },
    include: {
      client: true,
      payments: true,
      proofPieces: true,
      disputes: true,
      messages: { where: { status: 'ENVOYE' } },
      organisation: { include: { users: { orderBy: BOSS_ORDER } } },
    },
  });
  if (!inv) throw new Error('Facture introuvable');
  return inv;
}

export async function loadSummaryData(
  orgId: string, invoiceId: string, asOf: ISODate, bailiff: { name: string; office: string } | null,
): Promise<SummaryData> {
  const [inv, view] = await Promise.all([loadInvoice(orgId, invoiceId), getInvoiceView(orgId, invoiceId, asOf)]);
  const timeline: SummaryData['timeline'] = [
    { date: inv.issueDate, label: `Facture ${inv.number} émise` },
    { date: inv.dueDate, label: 'Échéance de paiement' },
  ];
  for (const m of inv.messages) {
    if (!m.sentAt) continue;
    const what = m.kind === 'MISE_EN_DEMEURE' ? 'Mise en demeure envoyée' : 'Relance envoyée';
    timeline.push({ date: todayParis(m.sentAt), label: `${what} à ${inv.client.email ?? 'votre client'} : « ${m.subject} »` });
    if (m.deliveredAt) timeline.push({ date: todayParis(m.deliveredAt), label: 'E-mail remis dans la boîte du client' });
  }
  for (const p of inv.proofPieces) {
    if (p.type === 'PREUVE_RECEPTION' && p.source === 'DEBITEUR') {
      timeline.push({ date: todayParis(p.createdAt), label: 'Espace de paiement consulté par le client' });
    }
  }
  for (const p of inv.payments) timeline.push({ date: p.date, label: `Paiement reçu : ${formatEuros(p.amount)}` });
  for (const d of inv.disputes) {
    timeline.push({ date: todayParis(d.createdAt), label: `Litige signalé par le client : ${DISPUTE_LABELS[d.reason]}` });
    if (d.resolvedAt) timeline.push({ date: todayParis(d.resolvedAt), label: 'Litige résolu' });
  }
  // Tri stable par date.
  timeline.sort((a, b) => a.date.localeCompare(b.date));

  const paid = inv.payments.filter((p) => p.date <= asOf).reduce((s, p) => s + p.amount, 0);
  return {
    asOf,
    bailiff,
    creditor: {
      name: inv.organisation.name,
      siren: inv.organisation.siren,
      address: inv.organisation.address,
      email: inv.organisation.replyToEmail ?? inv.organisation.users[0]?.email ?? null,
    },
    debtor: { name: inv.client.name, siren: inv.client.siren, email: inv.client.email },
    invoice: { number: inv.number, issueDate: inv.issueDate, dueDate: inv.dueDate, amountTtc: inv.amountTtc },
    paid,
    outstanding: view.outstanding,
    charges: view.charges,
    chargesError: view.chargesError,
    procedure: view.routing.procedure,
    timeline,
  };
}

/** Archive ZIP du dossier : fiche de synthèse, décompte et pièces numérotées. */
export async function buildDossier(
  orgId: string, invoiceId: string, today: ISODate, bailiff: { name: string; office: string } | null,
): Promise<{ zip: Buffer; summaryPdf: Buffer; entries: DossierEntry[] }> {
  const inv = await loadInvoice(orgId, invoiceId);
  const pieces = orderedPieces(inv.proofPieces);
  const contents: Buffer[] = [];
  for (const p of pieces) {
    try {
      contents.push(await readFile(p.filePath));
    } catch {
      throw new DossierError(`La pièce « ${p.originalName} » est introuvable sur le serveur : ajoutez-la de nouveau.`);
    }
  }
  const entries = planEntries(inv.proofPieces);
  const data = await loadSummaryData(orgId, invoiceId, today, bailiff);
  const pdf = await summaryPdf(summaryLines(data, entries));
  const csv = statementCsv(
    buildStatement({
      number: inv.number,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      amountTtc: inv.amountTtc,
      payments: inv.payments.map((p) => ({ date: p.date, amount: p.amount })),
      charges: data.charges,
      asOf: today,
    }),
  );
  const zip = new JSZip();
  zip.file(entries[0].fileName, pdf);
  zip.file(entries[1].fileName, csv);
  pieces.forEach((_, i) => zip.file(entries[i + 2].fileName, contents[i]));
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { zip: buffer, summaryPdf: pdf, entries };
}

/** Erreur dont le message s'adresse au dirigeant tel quel. */
export class DossierError extends Error {}

/** Message montré au dirigeant : jamais le texte technique d'une erreur imprévue. */
export function dossierErrorMessage(e: unknown): string {
  return e instanceof DossierError || e instanceof InvoiceBusyError ? e.message : "L'envoi n'a pas abouti : réessayez. Si le problème continue, écrivez-nous.";
}
