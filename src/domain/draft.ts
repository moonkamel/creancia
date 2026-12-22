import { addDays } from './dates';
import type { Cents, ISODate } from './types';

export type UnconfirmedField = 'number' | 'amountTtc' | 'alreadyPaid';

/** Ce qui a été lu sur un document. `null` : absent ou illisible, jamais deviné. */
export interface ReadInvoice {
  kind: 'FACTURE' | 'AVOIR' | 'AUTRE' | null;
  number: string | null;
  currency: string | null;
  issueDate: ISODate | null;
  dueDate: ISODate | null;
  amountTtc: Cents | null;
  alreadyPaid: Cents | null;
  sellerName: string | null;
  sellerSiren: string | null;
  buyerName: string | null;
  buyerSiren: string | null;
  buyerEmail: string | null;
  /** Valeurs que le code n'a pas retrouvées dans le texte du document. */
  unconfirmed: UnconfirmedField[];
}

/** Valeurs du formulaire de vérification (chaînes, montants « 1200,00 »). */
export interface DraftValues {
  number: string;
  clientName: string;
  clientSiren: string;
  clientEmail: string;
  issueDate: string;
  dueDate: string;
  amountTtc: string;
  alreadyPaid: string;
}

export interface DraftChecks {
  /** Le dirigeant doit cocher la case de vérification pour confirmer. */
  mustAck: string[];
  toCheck: string[];
}

const UNCONFIRMED_LABELS: Record<UnconfirmedField, string> = {
  number: 'Numéro',
  amountTtc: 'Montant',
  alreadyPaid: 'Montant déjà payé',
};

export function draftChecks(read: ReadInvoice | null, org: { siren: string; paymentTermsDays: number }): DraftChecks {
  const mustAck: string[] = [];
  const toCheck: string[] = [];
  if (!read) return { mustAck, toCheck };
  if (read.kind === 'AVOIR') mustAck.push('Ce document semble être un avoir, pas une facture à encaisser.');
  if (read.kind === 'AUTRE') mustAck.push('Ce document ne semble pas être une facture.');
  const fromSomeoneElse = read.sellerSiren ? read.sellerSiren !== org.siren : read.buyerSiren === org.siren;
  if (fromSomeoneElse) {
    mustAck.push(`Cette facture semble émise par ${read.sellerName ?? 'une autre entreprise'}, pas par votre entreprise.`);
  } else if (!read.sellerSiren && read.sellerName) {
    toCheck.push(`Émetteur lu : ${read.sellerName}. Vérifiez que cette facture vient bien de votre entreprise.`);
  }
  if (read.currency && read.currency !== 'EUR') mustAck.push(`Cette facture semble libellée en ${read.currency}, pas en euros.`);
  if (!read.dueDate) toCheck.push(`Échéance non trouvée : calculée avec votre délai habituel (${org.paymentTermsDays} jours).`);
  for (const f of read.unconfirmed) {
    toCheck.push(`${UNCONFIRMED_LABELS[f]} à vérifier : il n’a pas été retrouvé tel quel dans le document.`);
  }
  return { mustAck, toCheck };
}

const sameNameKey = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const euros = (c: Cents | null) => (c === null ? '' : (c / 100).toFixed(2).replace('.', ','));

export function proposedValues(
  read: ReadInvoice | null,
  org: { paymentTermsDays: number },
  knownClients: Array<{ name: string; siren: string | null; email: string | null }>,
): DraftValues {
  const buyerSiren = read?.buyerSiren ?? null;
  const buyerName = read?.buyerName ?? '';
  // Un client déjà connu garde son nom et son e-mail enregistrés : pas de doublon pour une majuscule.
  const known =
    (buyerSiren && knownClients.find((c) => c.siren === buyerSiren)) ||
    (buyerName && knownClients.find((c) => (!c.siren || !buyerSiren) && sameNameKey(c.name) === sameNameKey(buyerName))) ||
    null;
  const issueDate = read?.issueDate ?? '';
  return {
    number: read?.number ?? '',
    clientName: known?.name ?? buyerName,
    clientSiren: known?.siren ?? buyerSiren ?? '',
    clientEmail: known?.email ?? read?.buyerEmail ?? '',
    issueDate,
    dueDate: read?.dueDate ?? (issueDate ? addDays(issueDate, org.paymentTermsDays) : ''),
    amountTtc: euros(read?.amountTtc ?? null),
    alreadyPaid: euros(read?.alreadyPaid ?? null),
  };
}
