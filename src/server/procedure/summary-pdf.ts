import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { DossierEntry, SummaryData } from './archive';
import { formatEuros, frDate } from '@/domain/compose';
import { PROCEDURE_LEGAL_NOTES, PROCEDURE_REASONS } from '@/domain/routing';

// Caractères que la police standard (WinAnsi) sait écrire, en plus du Latin-1 imprimable.
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const REPLACEMENTS: Record<string, string> = { '\u202F': ' ', '\u2009': ' ', '\u2192': '->', '\u2026': '…', '\u2212': '-' };

/** Rend un texte écrivable avec la police standard du PDF ; l'euro et la ponctuation française sont gardés. */
export function pdfSafe(text: string): string {
  let out = '';
  for (const ch of text) {
    const r = REPLACEMENTS[ch];
    if (r !== undefined) out += r;
    else {
      const c = ch.codePointAt(0)!;
      out += (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_EXTRA.has(ch) ? ch : '?';
    }
  }
  return out;
}

/** Lignes de la fiche de synthèse ; une ligne qui commence par « # » est un titre. */
export function summaryLines(d: SummaryData, entries: DossierEntry[]): string[] {
  const l: string[] = [];
  l.push(`# Dossier de recouvrement — facture ${d.invoice.number}`);
  l.push(`Préparé le ${frDate(d.asOf)} avec Créancia.`);
  if (d.bailiff) l.push(`Destinataire : ${d.bailiff.name}, ${d.bailiff.office}`);
  l.push('');
  l.push('# Créancier');
  l.push(d.creditor.name);
  l.push(`SIREN : ${d.creditor.siren}`);
  if (d.creditor.address) l.push(`Adresse : ${d.creditor.address}`);
  if (d.creditor.email) l.push(`Contact : ${d.creditor.email}`);
  l.push('');
  l.push('# Débiteur');
  l.push(d.debtor.name);
  if (d.debtor.siren) l.push(`SIREN : ${d.debtor.siren}`);
  if (d.debtor.email) l.push(`E-mail : ${d.debtor.email}`);
  l.push('');
  l.push('# Créance');
  l.push(`Facture ${d.invoice.number} : ${formatEuros(d.invoice.amountTtc)} TTC, émise le ${frDate(d.invoice.issueDate)}, échue le ${frDate(d.invoice.dueDate)}.`);
  l.push(`Paiements reçus : ${formatEuros(d.paid)}`);
  l.push(`Principal restant dû : ${formatEuros(d.outstanding)}`);
  if (d.charges) {
    l.push(`Pénalités de retard : ${formatEuros(d.charges.penalties)}`);
    l.push(`Indemnité forfaitaire de recouvrement : ${formatEuros(d.charges.indemnity)}`);
    l.push(`Total dû au ${frDate(d.asOf)} : ${formatEuros(d.charges.totalDue)}`);
  } else {
    l.push(`Pénalités : non calculées (${d.chargesError ?? 'taux de référence manquant'}).`);
  }
  l.push('Détail ligne à ligne : 01-decompte.csv.');
  l.push('');
  l.push('# Procédure visée');
  l.push(PROCEDURE_REASONS[d.procedure]);
  const note = PROCEDURE_LEGAL_NOTES[d.procedure];
  if (note) l.push(note);
  l.push('');
  l.push('# Chronologie');
  for (const e of d.timeline) l.push(`${frDate(e.date)} — ${e.label}`);
  l.push('');
  l.push('# Pièces');
  for (const e of entries) l.push(`${e.fileName} : ${e.label}`);
  return l;
}

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;

export async function summaryPdf(lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(lines[0]?.replace(/^# /, '') ?? 'Dossier de recouvrement'));
  doc.setProducer('Créancia');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const width = A4[0] - 2 * MARGIN;
  let page = doc.addPage(A4);
  let y = A4[1] - MARGIN;

  const draw = (text: string, font: typeof regular, size: number) => {
    // Retour à la ligne par mots.
    const words = text.split(' ');
    let line = '';
    const flush = () => {
      if (y < MARGIN + size) {
        page = doc.addPage(A4);
        y = A4[1] - MARGIN;
      }
      page.drawText(line, { x: MARGIN, y, size, font, color: rgb(0.1, 0.1, 0.1) });
      y -= size * 1.4;
      line = '';
    };
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(candidate, size) > width && line) {
        flush();
        line = w;
      } else line = candidate;
    }
    flush();
  };

  for (const raw of lines) {
    const text = pdfSafe(raw);
    if (text === '') y -= 6;
    else if (text.startsWith('# ')) draw(text.slice(2), bold, 12);
    else draw(text, regular, 10);
  }
  return Buffer.from(await doc.save());
}
