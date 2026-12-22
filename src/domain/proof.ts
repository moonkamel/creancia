export type ProofType =
  | 'FACTURE'
  | 'BON_COMMANDE'
  | 'CGV'
  | 'PREUVE_LIVRAISON'
  | 'PREUVE_RECEPTION'
  | 'RELANCE'
  | 'MISE_EN_DEMEURE'
  | 'AUTRE';

export interface ProofAssessment {
  dots: 0 | 1 | 2 | 3 | 4;
  missing: ProofType[];
  receivedWithoutRefusal: boolean;
}

export const PROOF_LABELS: Record<ProofType, string> = {
  FACTURE: 'Facture',
  BON_COMMANDE: 'Bon de commande ou devis signé',
  CGV: 'Conditions générales de vente acceptées',
  PREUVE_LIVRAISON: 'Preuve de livraison ou de réalisation',
  PREUVE_RECEPTION: 'Preuve de réception de la facture',
  RELANCE: 'Relance',
  MISE_EN_DEMEURE: 'Mise en demeure',
  AUTRE: 'Autre pièce',
};

export function assessProof(present: ProofType[], contested: boolean): ProofAssessment {
  const has = new Set(present);
  const checks: Array<[boolean, ProofType]> = [
    [has.has('FACTURE'), 'FACTURE'],
    [has.has('BON_COMMANDE') || has.has('CGV'), 'BON_COMMANDE'],
    [has.has('PREUVE_LIVRAISON'), 'PREUVE_LIVRAISON'],
    [has.has('PREUVE_RECEPTION'), 'PREUVE_RECEPTION'],
  ];
  const missing = checks.filter(([ok]) => !ok).map(([, type]) => type);
  return {
    dots: (checks.length - missing.length) as ProofAssessment['dots'],
    missing,
    receivedWithoutRefusal: has.has('PREUVE_RECEPTION') && !contested,
  };
}
