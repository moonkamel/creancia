import { describe, expect, it } from 'vitest';
import { assessDossier, checkProcedureEvent, nextStatuses, type DossierInput } from '@/domain/dossier';

const full: DossierInput = {
  procedure: 'L126',
  outstanding: 120000,
  plan: null,
  openProcedure: false,
  present: ['FACTURE', 'BON_COMMANDE', 'PREUVE_LIVRAISON', 'PREUVE_RECEPTION', 'MISE_EN_DEMEURE'],
  bailiffChosen: true,
};

describe('assessDossier', () => {
  it('dossier complet : prêt, sans avertissement', () => {
    expect(assessDossier(full)).toEqual({ ready: true, blockers: [], warnings: [] });
  });
  it('procédure à confirmer : pas prête', () => {
    const r = assessDossier({ ...full, procedure: 'L126_A_CONFIRMER' });
    expect(r.ready).toBe(false);
    expect(r.blockers).toHaveLength(1);
    expect(r.blockers[0].startsWith("Cette facture n'est pas prête :")).toBe(true);
  });
  it('sans facture ni commissaire : deux blocages dans l’ordre', () => {
    const r = assessDossier({ ...full, present: ['BON_COMMANDE', 'PREUVE_LIVRAISON', 'MISE_EN_DEMEURE'], bailiffChosen: false });
    expect(r.blockers).toEqual(['Ajoutez la facture (PDF) au dossier.', 'Choisissez votre commissaire de justice dans les réglages.']);
  });
  it('petite créance sans mise en demeure : prête avec avertissement', () => {
    const r = assessDossier({ ...full, procedure: 'L125_1', present: ['FACTURE', 'CGV', 'PREUVE_LIVRAISON'] });
    expect(r.ready).toBe(true);
    expect(r.warnings).toEqual(["Aucune mise en demeure n'a été envoyée : le commissaire de justice pourra vous la demander."]);
  });
  it('sans pièces de fond : deux autres avertissements', () => {
    const r = assessDossier({ ...full, present: ['FACTURE', 'MISE_EN_DEMEURE'] });
    expect(r.warnings).toEqual([
      'Sans bon de commande ni conditions générales acceptées, la créance sera plus difficile à prouver.',
      'Sans preuve de livraison, la créance sera plus difficile à prouver.',
    ]);
  });
  it('procédure déjà ouverte, échéancier, facture réglée', () => {
    expect(assessDossier({ ...full, openProcedure: true }).blockers).toEqual(['Un dossier a déjà été transmis pour cette facture.']);
    expect(assessDossier({ ...full, plan: 'ACCEPTE' }).blockers).toEqual(['Un échéancier est en cours avec votre client.']);
    expect(assessDossier({ ...full, outstanding: 0, procedure: 'AUCUNE' }).blockers).toEqual(['Cette facture est réglée.']);
  });
});

describe('suivi de procédure', () => {
  it('statuts suivants', () => {
    expect(nextStatuses('NON_CONTESTATION')).toEqual(['TITRE_OBTENU', 'SAISIE', 'REGLEE', 'ABANDONNEE']);
    expect(nextStatuses('ENVOYEE')).toEqual(['COMMANDEMENT_SIGNIFIE', 'NON_CONTESTATION', 'TITRE_OBTENU', 'SAISIE', 'REGLEE', 'ABANDONNEE']);
    expect(nextStatuses('REGLEE')).toEqual([]);
    expect(nextStatuses('ABANDONNEE')).toEqual([]);
  });
  it('contrôle d’une étape', () => {
    expect(checkProcedureEvent('ENVOYEE', 'TITRE_OBTENU', '2026-11-15', '2026-11-10', '2026-11-20')).toBeNull();
    expect(checkProcedureEvent('TITRE_OBTENU', 'COMMANDEMENT_SIGNIFIE', '2026-11-15', '2026-11-10', '2026-11-20')).toBe('Étape impossible depuis le statut actuel.');
    expect(checkProcedureEvent('ENVOYEE', 'TITRE_OBTENU', '2026-11-21', '2026-11-10', '2026-11-20')).toBe('La date ne peut pas être dans le futur.');
    expect(checkProcedureEvent('ENVOYEE', 'TITRE_OBTENU', '2026-11-09', '2026-11-10', '2026-11-20')).toBe("La date ne peut pas précéder l'étape précédente.");
  });
});
