import type { Cents, ISODate } from './types';

export interface BankInvoice {
  id: string;
  number: string;
  clientName: string;
  outstanding: Cents;
  issueDate: ISODate;
}

export interface Credit {
  label: string;
  amount: Cents;
  date: ISODate;
}

export type BankMatch =
  /** Le virement cite la facture et le montant convient (exact, ou partiel avec le nom du client) : enregistré sans question. */
  | { kind: 'AUTO'; allocations: Array<{ invoiceId: string; amount: Cents }> }
  /** Il concerne peut-être ces factures : leurs relances attendent la réponse de l'entreprise. */
  | { kind: 'DEMANDER'; candidates: string[] };

/** Un numéro plus court (« 12 ») peut apparaître par hasard dans un libellé : il ne compte qu'avec le montant exact. */
const STRONG_NUMBER = 5;
/** Au-delà, un même montant sur autant de factures n'indique plus rien. */
const MAX_SAME_AMOUNT = 3;
const IGNORED_WORDS = new Set([
  'SARL', 'SAS', 'SASU', 'EURL', 'SCI', 'SNC', 'SCOP', 'SELARL', 'STE', 'SOCIETE', 'ETS', 'ETABLISSEMENTS', 'ENTREPRISE', 'GROUPE', 'LES', 'DES', 'THE', 'AND', 'MONSIEUR', 'MADAME', 'MME',
]);

const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toUpperCase();
const words = (s: string) => fold(s).split(/[^A-Z0-9]+/).filter(Boolean);

/** Le numéro, quels que soient ses séparateurs, sans être un morceau d'un numéro plus long. */
function cites(label: string, number: string): boolean {
  const chars = [...fold(number).replace(/[^A-Z0-9]/g, '')];
  if (!chars.some((c) => /\d/.test(c))) return false;
  return new RegExp(`(?<![A-Z0-9])${chars.join('[^A-Z0-9]*')}(?![A-Z0-9])`).test(fold(label));
}

function namesClient(label: Set<string>, clientName: string): boolean {
  const all = words(clientName);
  const useful = all.filter((w) => w.length >= 3 && !IGNORED_WORDS.has(w));
  const wanted = useful.length ? useful : all;
  // Les banques tronquent les noms longs : deux mots suffisent.
  return wanted.length > 0 && wanted.filter((w) => label.has(w)).length >= Math.min(2, wanted.length);
}

/** Factures payées par un virement reçu. Dans le doute, on demande ; null si rien ne correspond. */
export function matchCredit(c: Credit, invoices: BankInvoice[]): BankMatch | null {
  // Les versements de Stripe regroupent des paiements déjà enregistrés un par un.
  if (c.amount <= 0 || /\bSTRIPE\b/.test(fold(c.label))) return null;
  const issued = invoices.filter((i) => i.issueDate <= c.date);
  const cited = issued.filter((i) => {
    const strong = i.number.replace(/[^A-Za-z0-9]/g, '').length >= STRONG_NUMBER;
    return (strong || i.outstanding === c.amount) && cites(c.label, i.number);
  });
  const label = new Set(words(c.label));
  if (cited.length) {
    const open = cited.filter((i) => i.outstanding > 0);
    if (!open.length) return null;
    // Une date du libellé peut ressembler à un numéro : un montant partiel ne suffit pas sans le nom du client.
    const [one] = open;
    if (open.length === 1 && (c.amount === one.outstanding || (c.amount < one.outstanding && namesClient(label, one.clientName)))) return { kind: 'AUTO', allocations: [{ invoiceId: one.id, amount: c.amount }] };
    if (open.reduce((n, i) => n + i.outstanding, 0) === c.amount) {
      return { kind: 'AUTO', allocations: open.map((i) => ({ invoiceId: i.id, amount: i.outstanding })) };
    }
    return { kind: 'DEMANDER', candidates: open.map((i) => i.id) };
  }
  const open = issued.filter((i) => i.outstanding > 0);
  const named = open.filter((i) => namesClient(label, i.clientName));
  const exact = named.filter((i) => i.outstanding === c.amount);
  if (named.length) return { kind: 'DEMANDER', candidates: (exact.length ? exact : named).map((i) => i.id) };
  const sameAmount = open.filter((i) => i.outstanding === c.amount);
  return sameAmount.length && sameAmount.length <= MAX_SAME_AMOUNT ? { kind: 'DEMANDER', candidates: sameAmount.map((i) => i.id) } : null;
}
