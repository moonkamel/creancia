// Sans dépendance serveur : importable depuis les composants client.
export type CsvField =
  | 'number'
  | 'clientName'
  | 'clientSiren'
  | 'clientEmail'
  | 'issueDate'
  | 'dueDate'
  | 'amountTtc'
  | 'alreadyPaid';

export const FIELD_LABELS: Record<CsvField, string> = {
  number: 'Numéro de facture',
  clientName: 'Client',
  clientSiren: 'SIREN du client',
  clientEmail: 'E-mail du client',
  issueDate: 'Date de facture',
  dueDate: "Date d'échéance",
  amountTtc: 'Montant TTC',
  alreadyPaid: 'Déjà payé',
};

export const REQUIRED_FIELDS: CsvField[] = ['number', 'clientName', 'issueDate', 'amountTtc'];


function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Synonymes reconnus, du plus précis au plus général. */
const SYNONYMS: Array<[CsvField, string[]]> = [
  ['clientSiren', ['siren', 'siren client']],
  ['clientEmail', ['email', 'e mail', 'mail', 'courriel', 'email client']],
  ['dueDate', ['echeance', 'date d echeance', 'date echeance', 'date limite de paiement']],
  ['alreadyPaid', ['paye', 'deja paye', 'deja regle', 'regle', 'montant regle', 'montant paye']],
  ['amountTtc', ['montant ttc', 'ttc', 'total ttc', 'total', 'montant']],
  ['issueDate', ['date', 'date facture', 'date de facture', 'date d emission']],
  ['clientName', ['client', 'raison sociale', 'nom client', 'societe']],
  ['number', ['n facture', 'no facture', 'numero', 'numero de facture', 'numero facture', 'facture', 'n']],
];

export function guessMapping(headers: string[]): Partial<Record<CsvField, number>> {
  const mapping: Partial<Record<CsvField, number>> = {};
  const used = new Set<number>();
  const normalized = headers.map(normalize);
  for (const [field, words] of SYNONYMS) {
    const idx = normalized.findIndex((h, i) => !used.has(i) && words.includes(h));
    if (idx >= 0) {
      mapping[field] = idx;
      used.add(idx);
    }
  }
  return mapping;
}
