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

