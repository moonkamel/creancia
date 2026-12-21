import { addMonths, addYears } from './dates';
import type { Cents, CommercantStatus, ISODate } from './types';

export type Procedure =
  | 'AUCUNE'
  | 'DECLARATION_CREANCE'
  | 'LITIGE'
  | 'STATUT_A_CONFIRMER'
  | 'STATUT_ENTREPRISE_A_CONFIRMER'
  | 'MONTANT_A_RECALCULER'
  | 'L126'
  | 'L126_A_CONFIRMER'
  | 'L125_1'
  | 'INJONCTION_DE_PAYER';

export interface RoutingInput {
  dueDate: ISODate;
  asOf: ISODate;
  outstanding: Cents;
  /** null quand le total dû ne peut pas être calculé (taux de référence manquant). */
  totalDue: Cents | null;
  contested: boolean;
  creditorCommercant: CommercantStatus;
  debtorCommercant: CommercantStatus;
  collectiveProcedurePublishedAt: ISODate | null;
  receivedWithoutRefusal: boolean;
}

export interface Routing {
  procedure: Procedure;
  reason: string;
  deadline: ISODate | null;
  prescriptionDate: ISODate;
}

/** Seuil de la procédure des petites créances, intérêts compris, borne incluse. */
export const SMALL_CLAIM_CEILING: Cents = 500_000;

export const PROCEDURE_REASONS: Record<Procedure, string> = {
  AUCUNE: "Rien à faire pour l'instant.",
  DECLARATION_CREANCE:
    'Votre client est en procédure collective : déclarez votre créance au mandataire avant la date limite.',
  LITIGE: "Votre client conteste la facture : réglons d'abord le désaccord.",
  STATUT_A_CONFIRMER: 'Confirmez si votre client est commerçant pour choisir la bonne procédure.',
  STATUT_ENTREPRISE_A_CONFIRMER: 'Confirmez si votre entreprise est commerçante pour choisir la bonne procédure.',
  MONTANT_A_RECALCULER:
    "Le montant dû ne peut pas être calculé tant qu'un taux de référence manque : la procédure sera proposée ensuite.",
  L126: "Votre client ne répond plus et n'a jamais contesté : un commissaire de justice peut obtenir un ordre de payer sans procès.",
  L126_A_CONFIRMER:
    'Un ordre de payer sans procès est possible si vous prouvez que votre client a bien reçu la facture.',
  L125_1: "Un commissaire de justice peut proposer à votre client un accord qui aura la force d'un jugement.",
  INJONCTION_DE_PAYER: 'Il faudra demander au tribunal une injonction de payer.',
};

/** Références juridiques, affichées seulement dans le bloc « En savoir plus ». */
export const PROCEDURE_LEGAL_NOTES: Record<Procedure, string | null> = {
  AUCUNE: null,
  DECLARATION_CREANCE: 'Déclaration de créance : art. L622-24 et R622-24 du code de commerce (2 mois après la publication au BODACC).',
  LITIGE: null,
  STATUT_A_CONFIRMER: null,
  STATUT_ENTREPRISE_A_CONFIRMER: null,
  MONTANT_A_RECALCULER: null,
  L126: "Procédure de recouvrement des créances commerciales incontestées : art. L126-1 à L126-6 du code des procédures civiles d'exécution.",
  L126_A_CONFIRMER:
    "Procédure de recouvrement des créances commerciales incontestées : art. L126-1 à L126-6 du code des procédures civiles d'exécution.",
  L125_1: "Procédure simplifiée de recouvrement des petites créances : art. L125-1 du code des procédures civiles d'exécution (jusqu'à 5 000 €).",
  INJONCTION_DE_PAYER: 'Injonction de payer : art. 1405 et suivants du code de procédure civile.',
};

function decide(i: RoutingInput): { procedure: Procedure; deadline: ISODate | null } {
  if (i.outstanding === 0 || i.asOf <= i.dueDate) return { procedure: 'AUCUNE', deadline: null };
  if (i.collectiveProcedurePublishedAt) {
    return { procedure: 'DECLARATION_CREANCE', deadline: addMonths(i.collectiveProcedurePublishedAt, 2) };
  }
  if (i.contested) return { procedure: 'LITIGE', deadline: null };
  if (i.debtorCommercant === 'A_CONFIRMER') return { procedure: 'STATUT_A_CONFIRMER', deadline: null };
  // Le statut de l'entreprise ne compte que si le client est commerçant (facture entre commerçants).
  if (i.debtorCommercant === 'OUI') {
    if (i.creditorCommercant === 'A_CONFIRMER') return { procedure: 'STATUT_ENTREPRISE_A_CONFIRMER', deadline: null };
    if (i.creditorCommercant === 'OUI') {
      return { procedure: i.receivedWithoutRefusal ? 'L126' : 'L126_A_CONFIRMER', deadline: null };
    }
  }
  if (i.totalDue === null) return { procedure: 'MONTANT_A_RECALCULER', deadline: null };
  if (i.totalDue <= SMALL_CLAIM_CEILING) return { procedure: 'L125_1', deadline: null };
  return { procedure: 'INJONCTION_DE_PAYER', deadline: null };
}

export function recommendProcedure(i: RoutingInput): Routing {
  const { procedure, deadline } = decide(i);
  return { procedure, reason: PROCEDURE_REASONS[procedure], deadline, prescriptionDate: addYears(i.dueDate, 5) };
}
