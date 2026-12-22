import { describe, expect, it } from 'vitest';
import { recommendProcedure, type Procedure, type RoutingInput } from '@/domain/routing';

const base: RoutingInput = {
  dueDate: '2026-09-30',
  asOf: '2026-11-15',
  outstanding: 1_200_000,
  totalDue: 1_200_000,
  contested: false,
  creditorCommercant: 'OUI',
  debtorCommercant: 'OUI',
  collectiveProcedurePublishedAt: null,
  receivedWithoutRefusal: true,
};

describe('recommendProcedure', () => {
  it('oriente une facture B2B non contestée et reçue vers la procédure sans juge', () => {
    expect(recommendProcedure(base)).toMatchObject({ procedure: 'L126', deadline: null, prescriptionDate: '2031-09-30' });
  });

  it('demande la preuve de réception avant la procédure sans juge', () => {
    expect(recommendProcedure({ ...base, receivedWithoutRefusal: false }).procedure).toBe('L126_A_CONFIRMER');
  });

  it('impose la déclaration de créance en cas de procédure collective', () => {
    expect(recommendProcedure({ ...base, collectiveProcedurePublishedAt: '2026-11-10' })).toMatchObject({
      procedure: 'DECLARATION_CREANCE',
      deadline: '2027-01-10',
    });
  });

  it('traite le litige avant toute procédure', () => {
    expect(recommendProcedure({ ...base, contested: true }).procedure).toBe('LITIGE');
  });

  it('demande de confirmer un statut de commerçant incertain', () => {
    expect(recommendProcedure({ ...base, debtorCommercant: 'A_CONFIRMER' }).procedure).toBe('STATUT_A_CONFIRMER');
  });

  it('inclut la borne de 5 000 € pour les petites créances', () => {
    expect(recommendProcedure({ ...base, debtorCommercant: 'NON', totalDue: 500_000 }).procedure).toBe('L125_1');
  });

  it("passe à l'injonction de payer au-delà de 5 000 €", () => {
    expect(recommendProcedure({ ...base, debtorCommercant: 'NON', totalDue: 500_001 }).procedure).toBe('INJONCTION_DE_PAYER');
  });

  it("ne recommande rien pour une facture soldée ou pas encore échue", () => {
    expect(recommendProcedure({ ...base, outstanding: 0 }).procedure).toBe('AUCUNE');
    expect(recommendProcedure({ ...base, asOf: base.dueDate }).procedure).toBe('AUCUNE');
  });

  it("demande de confirmer le statut de l'entreprise elle-même", () => {
    const r = recommendProcedure({ ...base, creditorCommercant: 'A_CONFIRMER' });
    expect(r.procedure).toBe('STATUT_ENTREPRISE_A_CONFIRMER');
    expect(r.reason).toContain('votre entreprise');
  });

  it("n'a pas besoin du statut de l'entreprise quand le client n'est pas commerçant", () => {
    expect(recommendProcedure({ ...base, creditorCommercant: 'A_CONFIRMER', debtorCommercant: 'NON', totalDue: 400_000 }).procedure).toBe('L125_1');
  });

  it('ne choisit pas une procédure liée au montant quand le total dû est inconnu', () => {
    expect(recommendProcedure({ ...base, debtorCommercant: 'NON', totalDue: null }).procedure).toBe('MONTANT_A_RECALCULER');
    expect(recommendProcedure({ ...base, totalDue: null }).procedure).toBe('L126');
  });

  it("n'utilise aucun jargon juridique dans les explications", () => {
    const cases: RoutingInput[] = [
      base,
      { ...base, receivedWithoutRefusal: false },
      { ...base, collectiveProcedurePublishedAt: '2026-11-10' },
      { ...base, contested: true },
      { ...base, debtorCommercant: 'A_CONFIRMER' },
      { ...base, debtorCommercant: 'NON', totalDue: 500_000 },
      { ...base, debtorCommercant: 'NON', totalDue: 500_001 },
      { ...base, outstanding: 0 },
      { ...base, creditorCommercant: 'A_CONFIRMER' },
      { ...base, debtorCommercant: 'NON', totalDue: null },
    ];
    const seen = new Set<Procedure>();
    for (const c of cases) {
      const r = recommendProcedure(c);
      seen.add(r.procedure);
      expect(r.reason).not.toMatch(/L126|L125|CPCE/);
    }
    expect(seen.size).toBe(10);
  });
});
