import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChargesBreakdown } from '@/app/factures/[id]/ChargesBreakdown';

const charges = { daysLate: 45, penalties: 1234, indemnity: 4000, totalDue: 95234 } as never;
const render = (clientCommercant: 'OUI' | 'NON' | 'A_CONFIRMER') =>
  renderToStaticMarkup(ChargesBreakdown({ amountTtc: 90000, outstanding: 90000, charges, clientCommercant }));

describe('décompte de la fiche facture', () => {
  it('statut du client à confirmer : pénalités et indemnité présentées comme une estimation', () => {
    const html = render('A_CONFIRMER');
    expect(html).toContain('Estimation');
    expect(html).toContain('si votre client est commerçant');
  });
  it('client commerçant confirmé : montants affirmés', () => {
    expect(render('OUI')).not.toContain('Estimation');
  });
});
