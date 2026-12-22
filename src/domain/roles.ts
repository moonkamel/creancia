export type MemberRole = 'DIRIGEANT' | 'COLLABORATEUR' | 'COMPTABLE';

/**
 * « suivre » : ajouter des factures, noter un paiement, mettre en pause, compléter un client.
 * « decider » : ce qui engage l'entreprise : réglages, IBAN, validation des messages, échéanciers, dossiers, recommandés, accès.
 */
export type Permission = 'suivre' | 'decider';

const GRANTS: Record<MemberRole, Permission[]> = {
  DIRIGEANT: ['suivre', 'decider'],
  COLLABORATEUR: ['suivre'],
  COMPTABLE: [],
};

export const can = (role: MemberRole, permission: Permission): boolean => GRANTS[role].includes(permission);

export const ROLE_LABELS: Record<MemberRole, string> = {
  DIRIGEANT: 'Dirigeant',
  COLLABORATEUR: 'Collaborateur',
  COMPTABLE: 'Comptable',
};

/** Rôles que le dirigeant peut donner. */
export const INVITABLE_ROLES = ['COLLABORATEUR', 'COMPTABLE'] as const satisfies MemberRole[];

export const ROLE_HELP: Record<(typeof INVITABLE_ROLES)[number], string> = {
  COLLABORATEUR: 'Ajoute des factures, note les paiements, clôt un litige, met une relance en pause. Ne modifie pas les réglages et ne valide pas les envois.',
  COMPTABLE: 'Consulte tout et télécharge les dossiers, sans rien modifier.',
};
