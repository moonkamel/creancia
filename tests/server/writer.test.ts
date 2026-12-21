import { describe, expect, it } from 'vitest';
import { writeBody, type DraftFn, type WriteInput } from '@/server/ai/writer';

const input: WriteInput = {
  kind: 'CONSTAT', tone: 'CORDIAL', templateBody: 'Bonjour,\n\nModèle validé.', clientName: 'Dupont BTP',
  organisationName: 'Atelier Vert', daysLate: 2, previousMessages: 1,
};

describe('writeBody', () => {
  it('sans IA, le modèle', async () => {
    expect(await writeBody(input, null)).toEqual({ body: input.templateBody, aiUsed: false, fallbackReason: 'IA non configurée' });
  });
  it('texte IA accepté', async () => {
    const draft: DraftFn = async () => 'Bonjour, petit rappel amical.';
    expect(await writeBody(input, draft)).toEqual({ body: 'Bonjour, petit rappel amical.', aiUsed: true, fallbackReason: null });
  });
  it('montant inventé rejeté', async () => {
    const r = await writeBody(input, async () => 'Réglez 500 €');
    expect(r.body).toBe(input.templateBody);
    expect(r.aiUsed).toBe(false);
    expect(r.fallbackReason).toMatch(/^Garde-fou/);
  });
  it('erreur réseau', async () => {
    const r = await writeBody(input, async () => { throw new Error('ECONNRESET'); });
    expect(r).toEqual({ body: input.templateBody, aiUsed: false, fallbackReason: 'IA indisponible' });
  });
  it('refus', async () => {
    const r = await writeBody(input, async () => null);
    expect(r.body).toBe(input.templateBody);
    expect(r.aiUsed).toBe(false);
  });
});
