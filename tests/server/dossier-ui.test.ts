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
const render = (p: Partial<ProcedureBlockData>, extra: { disputeAfter?: boolean; notice?: string | null; resendBlocked?: string } = {}) =>
  renderToStaticMarkup(ProcedureBlock({ decide: true, p: { ...base, ...p }, disputeAfter: extra.disputeAfter ?? false, resendBlocked: extra.resendBlocked ?? null, error: null, notice: extra.notice ?? null, today: '2026-11-25' }));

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
  it('facture contestée ou réglée : plus de renvoi, et la raison si l’e-mail n’est jamais parti', () => {
    expect(render({}, { resendBlocked: 'Cette facture est réglée.' })).not.toContain('Renvoyer au commissaire');
    const html = render({ mailed: false }, { resendBlocked: 'Cette facture est réglée.' });
    expect(html).not.toContain('Renvoyer au commissaire');
    expect(html).toContain('Cette facture est réglée.');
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

vi.mock('@/app/factures/[id]/actions', () => ({ decidePlanAction: async () => {}, resolveDisputeAction: async () => {} }));

describe("bloc échéancier de la fiche", () => {
  it('mensualité dépassée « En retard » et pénalités hors échéancier signalées', async () => {
    const { PlanCard } = await import('@/app/factures/[id]/DebtorBlocks');
    const html = renderToStaticMarkup(PlanCard({
      decide: true,
      today: '2026-11-15', error: null,
      p: {
        id: 'pl', status: 'ACCEPTE', proposedAt: new Date('2026-10-20T09:00:00Z'), chargesLeftOut: 5200,
        installments: [
          { id: 'i1', rank: 1, dueDate: '2026-11-01', amount: 30000, remaining: 0 },
          { id: 'i2', rank: 2, dueDate: '2026-11-10', amount: 30000, remaining: 30000 },
          { id: 'i3', rank: 3, dueDate: '2026-12-10', amount: 30000, remaining: 30000 },
        ],
      },
    }));
    expect(html).toContain('En retard');
    expect(html).toContain('À venir');
    expect(html).toContain('ne font pas partie de l&#x27;échéancier');
  });
});
