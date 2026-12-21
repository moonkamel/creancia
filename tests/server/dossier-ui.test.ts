import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ProcedureBlock, type ProcedureBlockData } from '@/app/factures/[id]/ProcedureBlock';
import { confirmationError, disputeAfterSend } from '@/domain/dossier';
import { DossierError, dossierErrorMessage } from '@/server/procedure/archive';

// Les actions serveur dépendent de la session : hors sujet pour le rendu.
vi.mock('@/app/factures/[id]/dossier/actions', () => ({ addProcedureEventAction: async () => {}, resendDossierAction: async () => {} }));

const base: ProcedureBlockData = {
  id: 'p1', type: 'L126', status: 'ENVOYEE', sentAt: new Date('2026-11-20T09:00:00Z'), mailed: true,
  bailiff: { name: 'Maître Alpha', office: 'Étude Alpha' },
  events: [{ id: 'e1', status: 'ENVOYEE', date: '2026-11-20', note: '' }],
};
const render = (p: Partial<ProcedureBlockData>, extra: { disputeAfter?: boolean; notice?: string | null } = {}) =>
  renderToStaticMarkup(ProcedureBlock({ p: { ...base, ...p }, disputeAfter: extra.disputeAfter ?? false, error: null, notice: extra.notice ?? null, today: '2026-11-25' }));

describe('bloc procédure', () => {
  it('alerte rouge si le client conteste après l’envoi', () => {
    expect(render({}, { disputeAfter: true })).toContain('Votre client conteste la facture depuis l&#x27;envoi du dossier');
    expect(render({})).not.toContain('conteste');
  });
  it("e-mail non parti : invitation à renvoyer", () => {
    expect(render({ mailed: false })).toContain("L&#x27;e-mail au commissaire de justice n&#x27;est pas parti.");
  });
  it('e-mail parti : renvoi possible (nouveau lien) et résultat affiché', () => {
    const html = render({}, { notice: 'Dossier renvoyé à Maître Alpha.' });
    expect(html).toContain('Renvoyer au commissaire');
    expect(html).toContain('Dossier renvoyé à Maître Alpha.');
  });
  it('procédure close : plus de renvoi', () => {
    expect(render({ status: 'REGLEE' })).not.toContain('Renvoyer au commissaire');
  });
});

describe("règles de l'écran du dossier", () => {
  it('case de confirmation obligatoire', () => {
    expect(confirmationError(null)).toBe("Cochez la case pour confirmer l'envoi.");
    expect(confirmationError('oui')).toBeNull();
  });
  it('litige postérieur à l’envoi', () => {
    const sentAt = new Date('2026-11-20T09:00:00Z');
    expect(disputeAfterSend({ createdAt: new Date('2026-11-21T09:00:00Z') }, sentAt)).toBe(true);
    expect(disputeAfterSend({ createdAt: new Date('2026-11-19T09:00:00Z') }, sentAt)).toBe(false);
    expect(disputeAfterSend(null, sentAt)).toBe(false);
  });
  it('message au dirigeant : jamais de texte technique', () => {
    expect(dossierErrorMessage(new DossierError('La pièce « x » est introuvable.'))).toBe('La pièce « x » est introuvable.');
    expect(dossierErrorMessage(new Error('Invalid `prisma.procedure.create()` invocation'))).toBe(
      "L'envoi n'a pas abouti : réessayez. Si le problème continue, écrivez-nous.",
    );
  });
});
