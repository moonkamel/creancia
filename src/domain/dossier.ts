import type { ProofType } from './proof';
import { PROCEDURE_REASONS, type Procedure } from './routing';
import type { Cents, ISODate } from './types';

/** Procédures qui donnent lieu à un dossier pour le commissaire de justice. */
export const DOSSIER_PROCEDURES: Procedure[] = ['L126', 'L125_1', 'INJONCTION_DE_PAYER'];

export interface DossierInput {
  procedure: Procedure;
  outstanding: Cents;
  plan: 'ACCEPTE' | 'EN_ATTENTE' | null;
  openProcedure: boolean;
  present: ProofType[];
  bailiffChosen: boolean;
}

export interface DossierAssessment {
  ready: boolean;
  blockers: string[];
  warnings: string[];
}

export function assessDossier(i: DossierInput): DossierAssessment {
  const has = new Set(i.present);
  const blockers: string[] = [];
  if (i.outstanding <= 0) blockers.push('Cette facture est réglée.');
  else if (!DOSSIER_PROCEDURES.includes(i.procedure)) {
    blockers.push(`Cette facture n'est pas prête : ${PROCEDURE_REASONS[i.procedure]}`);
  }
  if (i.plan) blockers.push('Un échéancier est en cours avec votre client.');
  if (i.openProcedure) blockers.push('Un dossier a déjà été transmis pour cette facture.');
  if (!has.has('FACTURE')) blockers.push('Ajoutez la facture (PDF) au dossier.');
  if (!i.bailiffChosen) blockers.push('Choisissez votre commissaire de justice dans les réglages.');

  // [choix Claude, à valider par le juriste] la mise en demeure est conseillée, non exigée.
  const warnings: string[] = [];
  if (!has.has('MISE_EN_DEMEURE')) {
    warnings.push("Aucune mise en demeure n'a été envoyée : le commissaire de justice pourra vous la demander.");
  }
  if (!has.has('BON_COMMANDE') && !has.has('CGV')) {
    warnings.push('Sans bon de commande ni conditions générales acceptées, la créance sera plus difficile à prouver.');
  }
  if (!has.has('PREUVE_LIVRAISON')) warnings.push('Sans preuve de livraison, la créance sera plus difficile à prouver.');
  return { ready: blockers.length === 0, blockers, warnings };
}

/** Ce qui interdit de renvoyer au commissaire un dossier déjà transmis, ou null. */
export function resendBlocker(i: { outstanding: Cents; contested: boolean; disputedSince: boolean }): string | null {
  if (i.outstanding <= 0) return 'Cette facture est réglée : prévenez votre commissaire de justice au lieu de lui renvoyer le dossier.';
  if (i.contested || i.disputedSince) {
    return "Votre client conteste ou a contesté cette facture depuis l'envoi : le dossier ne peut plus être renvoyé tel quel. Prévenez votre commissaire de justice.";
  }
  return null;
}

export type ProcedureStatus =
  | 'ENVOYEE'
  | 'COMMANDEMENT_SIGNIFIE'
  | 'NON_CONTESTATION'
  | 'TITRE_OBTENU'
  | 'SAISIE'
  | 'REGLEE'
  | 'ABANDONNEE';

export const PROCEDURE_STATUS_ORDER: ProcedureStatus[] = [
  'ENVOYEE', 'COMMANDEMENT_SIGNIFIE', 'NON_CONTESTATION', 'TITRE_OBTENU', 'SAISIE', 'REGLEE', 'ABANDONNEE',
];

export const PROCEDURE_STATUS_LABELS: Record<ProcedureStatus, string> = {
  ENVOYEE: 'Dossier transmis',
  COMMANDEMENT_SIGNIFIE: 'Commandement de payer remis au client',
  NON_CONTESTATION: 'Pas de contestation dans le délai',
  TITRE_OBTENU: 'Ordre de payer obtenu (titre exécutoire)',
  SAISIE: 'Saisie engagée',
  REGLEE: 'Réglée',
  ABANDONNEE: 'Abandonnée',
};

export const CLOSED_STATUSES: ProcedureStatus[] = ['REGLEE', 'ABANDONNEE'];

export function nextStatuses(current: ProcedureStatus): ProcedureStatus[] {
  if (CLOSED_STATUSES.includes(current)) return [];
  const idx = PROCEDURE_STATUS_ORDER.indexOf(current);
  return PROCEDURE_STATUS_ORDER.filter((s, i) => i > idx || CLOSED_STATUSES.includes(s)).filter((s) => s !== current);
}

export function checkProcedureEvent(
  current: ProcedureStatus, next: ProcedureStatus, date: ISODate, lastDate: ISODate, today: ISODate,
): string | null {
  if (!nextStatuses(current).includes(next)) return 'Étape impossible depuis le statut actuel.';
  if (date > today) return 'La date ne peut pas être dans le futur.';
  if (date < lastDate) return "La date ne peut pas précéder l'étape précédente.";
  return null;
}

/** Conséquence d'une contestation selon la procédure en cours (sans jargon). */
export function disputeConsequence(procedureType: string): string {
  return procedureType === 'INJONCTION_DE_PAYER'
    ? 'le juge en sera informé et pourra être amené à trancher'
    : 'la procédure sans juge n’est plus possible';
}

/** La case « J'ai relu le dossier » doit être cochée pour envoyer. */
export function confirmationError(value: unknown): string | null {
  return value === 'oui' ? null : "Cochez la case pour confirmer l'envoi.";
}

/** Le client a-t-il contesté après l'envoi du dossier ? */
export function disputeAfterSend(dispute: { createdAt: Date } | null, sentAt: Date): boolean {
  return !!dispute && dispute.createdAt > sentAt;
}
