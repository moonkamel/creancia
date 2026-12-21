/** Motifs qu'un client peut invoquer pour contester une facture. */
export const DISPUTE_LABELS = {
  NON_LIVRE: 'Non livré ou non réalisé',
  NON_CONFORME: 'Non conforme à la commande',
  DEJA_PAYE: 'Déjà payé',
  MONTANT_ERRONE: 'Montant erroné',
  AUTRE: 'Autre',
} as const;
export type DisputeReasonCode = keyof typeof DISPUTE_LABELS;
