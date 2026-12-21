import { addDays } from './dates';
import type { LateCharges } from './penalties';
import type { Cents, ISODate, PaymentEvent } from './types';

export interface StatementLine {
  date: ISODate;
  label: string;
  debit: Cents;
  credit: Cents;
  balance: Cents;
}

export interface StatementInput {
  number: string;
  issueDate: ISODate;
  dueDate: ISODate;
  amountTtc: Cents;
  payments: PaymentEvent[];
  charges: LateCharges | null;
  asOf: ISODate;
}

export const frDate = (d: ISODate) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Décompte de la créance, ligne à ligne, avec solde cumulé. */
export function buildStatement(i: StatementInput): StatementLine[] {
  const lines: StatementLine[] = [];
  let balance = 0;
  const push = (date: ISODate, label: string, debit: Cents, credit: Cents) => {
    balance += debit - credit;
    lines.push({ date, label, debit, credit, balance });
  };
  push(i.issueDate, `Facture ${i.number}`, i.amountTtc, 0);
  const payments = i.payments.filter((p) => p.date <= i.asOf).sort((a, b) => a.date.localeCompare(b.date));
  for (const p of payments) push(p.date, 'Paiement reçu', 0, p.amount);
  if (i.charges) {
    if (i.charges.penalties > 0) {
      push(i.asOf, `Pénalités de retard du ${frDate(addDays(i.dueDate, 1))} au ${frDate(i.asOf)}`, i.charges.penalties, 0);
    }
    if (i.charges.indemnity > 0) push(i.asOf, 'Indemnité forfaitaire de recouvrement', i.charges.indemnity, 0);
  }
  return lines;
}

const amount = (c: Cents) => (c === 0 ? '' : (c / 100).toFixed(2).replace('.', ','));
const csvCell = (s: string) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV lisible par Excel en français : BOM UTF-8, « ; », virgule décimale. */
export function statementCsv(lines: StatementLine[]): string {
  const rows = [
    'Date;Libellé;Débit;Crédit;Solde',
    ...lines.map((l) =>
      [frDate(l.date), csvCell(l.label), amount(l.debit), amount(l.credit), (l.balance / 100).toFixed(2).replace('.', ',')].join(';'),
    ),
  ];
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
