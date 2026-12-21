import { describe, expect, it } from 'vitest';
import { assessProof } from '@/domain/proof';

describe('assessProof', () => {
  it('liste toutes les preuves manquantes pour un dossier vide', () => {
    expect(assessProof([], false)).toEqual({
      dots: 0,
      missing: ['FACTURE', 'BON_COMMANDE', 'PREUVE_LIVRAISON', 'PREUVE_RECEPTION'],
      receivedWithoutRefusal: false,
    });
  });

  it('compte les CGV comme preuve du contrat', () => {
    expect(assessProof(['FACTURE', 'CGV', 'PREUVE_LIVRAISON', 'PREUVE_RECEPTION'], false)).toEqual({
      dots: 4,
      missing: [],
      receivedWithoutRefusal: true,
    });
  });

  it("une facture contestée n'est pas « reçue sans refus »", () => {
    expect(assessProof(['FACTURE', 'CGV', 'PREUVE_LIVRAISON', 'PREUVE_RECEPTION'], true).receivedWithoutRefusal).toBe(false);
  });

  it('ne compte pas deux fois la même pièce', () => {
    expect(assessProof(['FACTURE', 'FACTURE'], false).dots).toBe(1);
  });
});
