import { describe, expect, it } from 'vitest';
import { reminderBlock, requiresApproval, type BlockInput } from '@/domain/reminder-rules';

const ok: BlockInput = {
  outstanding: 480000, totalPaid: 0, resumedPaid: 0, contested: false, paused: false,
  collectiveProcedure: false, clientEmail: 'compta@dupont.fr', scenarioActive: true,
};

describe('reminderBlock', () => {
  it('rien ne bloque', () => expect(reminderBlock(ok)).toBeNull());
  it('soldée', () => expect(reminderBlock({ ...ok, outstanding: 0 })).toBe('SOLDEE'));
  it('paiement partiel', () => expect(reminderBlock({ ...ok, totalPaid: 100 })).toBe('PAIEMENT_RECU'));
  it('reprise après paiement', () => expect(reminderBlock({ ...ok, totalPaid: 100, resumedPaid: 100 })).toBeNull());
  it('litige', () => expect(reminderBlock({ ...ok, contested: true })).toBe('LITIGE'));
  it('procédure collective', () => expect(reminderBlock({ ...ok, collectiveProcedure: true })).toBe('PROCEDURE_COLLECTIVE'));
  it('pause', () => expect(reminderBlock({ ...ok, paused: true })).toBe('PAUSE'));
  it('sans e-mail', () => expect(reminderBlock({ ...ok, clientEmail: null })).toBe('SANS_EMAIL'));
  it('sans e-mail (vide)', () => expect(reminderBlock({ ...ok, clientEmail: '  ' })).toBe('SANS_EMAIL'));
  it('inactif', () => expect(reminderBlock({ ...ok, scenarioActive: false })).toBe('RELANCES_INACTIVES'));
  it('échéancier proposé, en attente', () => expect(reminderBlock({ ...ok, plan: 'EN_ATTENTE' })).toBe('ECHEANCIER_DEMANDE'));
  it('échéancier accepté', () => expect(reminderBlock({ ...ok, plan: 'ACCEPTE' })).toBe('ECHEANCIER'));
  it('ordre : paiement reçu avant échéancier', () => expect(reminderBlock({ ...ok, totalPaid: 100, plan: 'ACCEPTE' })).toBe('PAIEMENT_RECU'));
  it('ordre : soldée avant litige', () => expect(reminderBlock({ ...ok, outstanding: 0, contested: true })).toBe('SOLDEE'));
});

describe('requiresApproval', () => {
  it('mise en demeure toujours', () => expect(requiresApproval('MISE_EN_DEMEURE', 1000, 500000)).toBe(true));
  it('au seuil, non', () => expect(requiresApproval('RELANCE', 500000, 500000)).toBe(false));
  it('au-dessus du seuil, oui', () => expect(requiresApproval('RELANCE', 500001, 500000)).toBe(true));
});

describe('procédure en cours', () => {
  it('dossier chez le commissaire', () => expect(reminderBlock({ ...ok, openProcedure: true })).toBe('PROCEDURE_EN_COURS'));
  it('procédure collective d’abord', () =>
    expect(reminderBlock({ ...ok, openProcedure: true, collectiveProcedure: true })).toBe('PROCEDURE_COLLECTIVE'));
});
