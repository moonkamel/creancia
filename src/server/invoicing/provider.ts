import type { Cents, ISODate } from '@/domain/types';

/** Facture telle que le logiciel de facturation la connaît. */
export interface ExternalInvoice {
  ref: string;
  number: string;
  issueDate: ISODate;
  dueDate: ISODate | null;
  amount: Cents;
  /** Reste à payer selon le logiciel. */
  remaining: Cents;
  /** AVOIR : annulée ou réduite par un avoir, la différence n'est pas un paiement. */
  state: 'OUVERTE' | 'AVOIR';
  customerRef: string | null;
}

export interface ExternalCustomer {
  name: string;
  siren: string | null;
  email: string | null;
  phone: string | null;
  street: string;
  postalCode: string;
  city: string;
}

/** Logiciel de facturation, en lecture seule. */
export interface InvoicingProvider {
  /** Vérifie l'accès aux factures et aux clients ; lève InvoicingAccessError s'il est refusé. */
  check(): Promise<void>;
  listInvoices(since: ISODate): Promise<ExternalInvoice[]>;
  getCustomer(ref: string): Promise<ExternalCustomer | null>;
}

/** Jeton refusé, retiré ou sans les droits de lecture. */
export class InvoicingAccessError extends Error {
  override name = 'InvoicingAccessError';
}
