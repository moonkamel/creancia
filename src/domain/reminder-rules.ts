import type { StepKind } from './scenario';
import type { Cents } from './types';

export type BlockReason =
  | 'SOLDEE'
  | 'PRELEVEMENT_EN_COURS'
  | 'VIREMENT_A_CONFIRMER'
  | 'PAIEMENT_RECU'
  | 'LITIGE'
  | 'ECHEANCIER_DEMANDE'
  | 'ECHEANCIER'
  | 'PAUSE'
  | 'PROCEDURE_COLLECTIVE'
  | 'PROCEDURE_EN_COURS'
  | 'SANS_EMAIL'
  | 'RELANCES_INACTIVES'
  | 'TAUX_MANQUANT';

export const BLOCK_LABELS: Record<BlockReason, string> = {
  SOLDEE: 'Facture soldée',
  PRELEVEMENT_EN_COURS: 'Prélèvement en cours : relances suspendues en attendant la réponse de la banque',
  VIREMENT_A_CONFIRMER: 'Un virement reçu paie peut-être cette facture : relances en attente de votre réponse',
  PAIEMENT_RECU: 'Paiement reçu : relances arrêtées',
  LITIGE: 'Facture contestée : relances arrêtées',
  ECHEANCIER_DEMANDE: 'Échéancier proposé par le client : à examiner',
  ECHEANCIER: 'Échéancier accepté : relances arrêtées',
  PAUSE: 'Relances en pause',
  PROCEDURE_COLLECTIVE: 'Client en procédure collective : déclarez votre créance au lieu de relancer',
  PROCEDURE_EN_COURS: 'Dossier chez le commissaire de justice',
  SANS_EMAIL: 'Adresse e-mail du client manquante',
  RELANCES_INACTIVES: 'Relances automatiques non activées',
  TAUX_MANQUANT: 'Taux de référence manquant : pénalités incalculables',
};

export interface BlockInput {
  outstanding: Cents;
  /** Total des paiements enregistrés sur la facture. */
  totalPaid: Cents;
  /** Total payé au moment où l'entreprise a repris les relances. */
  resumedPaid: Cents;
  contested: boolean;
  paused: boolean;
  collectiveProcedure: boolean;
  clientEmail: string | null;
  scenarioActive: boolean;
  /** Échéancier en cours sur la facture (accepté ou en attente de décision), sinon null. */
  plan?: 'ACCEPTE' | 'EN_ATTENTE' | null;
  /** Un dossier est chez le commissaire de justice (procédure ni réglée ni abandonnée). */
  openProcedure?: boolean;
  /** Le client a validé un prélèvement que sa banque n'a pas encore confirmé. */
  pendingDebit?: boolean;
  /** Un virement reçu correspond peut-être à cette facture. */
  pendingTransfer?: boolean;
}

/** Premier motif qui interdit de relancer, ou null. */
export function reminderBlock(i: BlockInput): BlockReason | null {
  if (i.outstanding <= 0) return 'SOLDEE';
  if (i.pendingDebit) return 'PRELEVEMENT_EN_COURS';
  if (i.pendingTransfer) return 'VIREMENT_A_CONFIRMER';
  if (i.totalPaid > i.resumedPaid) return 'PAIEMENT_RECU';
  if (i.contested) return 'LITIGE';
  if (i.plan === 'EN_ATTENTE') return 'ECHEANCIER_DEMANDE';
  if (i.plan === 'ACCEPTE') return 'ECHEANCIER';
  if (i.collectiveProcedure) return 'PROCEDURE_COLLECTIVE';
  if (i.openProcedure) return 'PROCEDURE_EN_COURS';
  if (i.paused) return 'PAUSE';
  if (!i.clientEmail?.trim()) return 'SANS_EMAIL';
  if (!i.scenarioActive) return 'RELANCES_INACTIVES';
  return null;
}

export function requiresApproval(kind: StepKind, amountTtc: Cents, thresholdCents: Cents): boolean {
  return kind === 'MISE_EN_DEMEURE' || amountTtc > thresholdCents;
}

export type MessageStatus = 'PLANIFIE' | 'A_VALIDER' | 'APPROUVE' | 'REPORTE' | 'ENVOI_EN_COURS' | 'ENVOYE' | 'ANNULE' | 'ECHEC';

export const MESSAGE_STATUS_LABELS: Record<MessageStatus, string> = {
  PLANIFIE: 'Prévue',
  A_VALIDER: 'À valider',
  APPROUVE: 'Approuvée',
  REPORTE: 'Reportée (sans réponse)',
  ENVOI_EN_COURS: 'Envoi en cours',
  ENVOYE: 'Envoyée',
  ANNULE: 'Annulée',
  ECHEC: "Échec d'envoi",
};
