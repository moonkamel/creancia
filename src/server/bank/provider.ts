import type { Cents, ISODate } from '@/domain/types';

export interface BankCredit {
  id: string;
  date: ISODate;
  amount: Cents;
  label: string;
}

export interface BankState {
  /** Moment où toutes les banques connectées ont été relues pour la dernière fois ; null si la première lecture n'est pas finie. */
  refreshedAt: Date | null;
  /** Connexion que l'entreprise doit autoriser de nouveau auprès de sa banque. */
  reconnectItem: string | null;
  /** Aucune banque connectée. */
  empty: boolean;
}

/** Accès en lecture seule au compte bancaire, par un prestataire agréé. Aucun virement n'est possible. */
export interface BankProvider {
  /** Crée l'espace de l'entreprise chez le prestataire. */
  createUser(reference: string): Promise<string>;
  /** Page du prestataire où l'entreprise choisit sa banque et donne son accord. */
  connectUrl(userId: string, o: { email: string; callbackUrl: string; reconnectItem: string | null }): Promise<string>;
  state(userId: string): Promise<BankState>;
  /** Virements reçus depuis cette date, et identifiants des écritures que la banque a retirées. */
  credits(userId: string, since: ISODate): Promise<{ credits: BankCredit[]; removed: string[] }>;
  /** Efface l'entreprise et ses données chez le prestataire. */
  deleteUser(userId: string): Promise<void>;
}
