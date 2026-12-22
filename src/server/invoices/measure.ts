import type { ReadInvoice, UnconfirmedField } from '@/domain/draft';
import type { Cents, ISODate } from '@/domain/types';
import { parseCsv, parseFrenchAmount, parseFrenchDate } from '@/server/import/csv';

export interface ExpectedInvoice {
  file: string;
  number: string;
  clientName: string;
  issueDate: ISODate;
  /** `null` : aucune échéance imprimée. */
  dueDate: ISODate | null;
  amountTtc: Cents;
}

/** Tableau « fichier ; numero ; client ; emission ; echeance ; montant », avec une ligne de titres. */
export function parseExpected(csv: string): ExpectedInvoice[] {
  return parseCsv(csv).rows.map(([file, number, clientName, issueDate, dueDate, amount]) => ({
    file: file.trim(),
    number: number.trim(),
    clientName: clientName.trim(),
    issueDate: parseFrenchDate(issueDate),
    dueDate: dueDate?.trim() ? parseFrenchDate(dueDate) : null,
    amountTtc: parseFrenchAmount(amount),
  }));
}

const key = (s: string | null) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Champs faux, et parmi eux ceux que rien ne signale au dirigeant (« silencieux ») :
 * une valeur fausse, présente, et sans avertissement. Ce sont les seuls vraiment dangereux.
 */
export function compareReading(read: ReadInvoice | null, e: ExpectedInvoice): { wrong: string[]; silent: string[] } {
  const fields: Array<{ label: string; ok: boolean; value: unknown; flag?: UnconfirmedField }> = [
    { label: 'numéro', ok: key(read?.number ?? null) === key(e.number), value: read?.number, flag: 'number' },
    { label: 'client', ok: key(read?.buyerName ?? null) === key(e.clientName), value: read?.buyerName },
    { label: 'émission', ok: read?.issueDate === e.issueDate, value: read?.issueDate },
    { label: 'échéance', ok: !!read && read.dueDate === e.dueDate, value: read?.dueDate },
    { label: 'montant', ok: read?.amountTtc === e.amountTtc, value: read?.amountTtc, flag: 'amountTtc' },
  ];
  const wrong = fields.filter((f) => !f.ok);
  const silent = wrong.filter((f) => f.value != null && !(f.flag && read?.unconfirmed.includes(f.flag)));
  return { wrong: wrong.map((f) => f.label), silent: silent.map((f) => f.label) };
}
