import { Money } from '@/components/Money';
import type { LateCharges } from '@/domain/penalties';

/** « Ce qu'on vous doit » : montant, reste dû et, si la facture est en retard, pénalités et indemnité. */
export function ChargesBreakdown({ amountTtc, outstanding, charges, clientCommercant }: {
  amountTtc: number;
  outstanding: number;
  charges: LateCharges | null;
  clientCommercant: 'OUI' | 'NON' | 'A_CONFIRMER';
}) {
  // Taux légal et indemnité ne valent qu'entre professionnels : tant que le statut du client n'est pas
  // confirmé, ce sont des estimations.
  const estimate = clientCommercant === 'A_CONFIRMER';
  return (
    <>
      <dl className="breakdown">
        <dt>Montant de la facture</dt><dd><Money cents={amountTtc} /></dd>
        <dt>Reste à payer</dt><dd><Money cents={outstanding} /></dd>
        {charges && outstanding > 0 && (
          <>
            <dt>Pénalités de retard ({charges.daysLate} jours){estimate && ' : estimation'}</dt><dd><Money cents={charges.penalties} /></dd>
            <dt>Indemnité forfaitaire de recouvrement{estimate && ' : estimation'}</dt><dd><Money cents={charges.indemnity} /></dd>
            <dt><strong>Total dû</strong></dt><dd><strong><Money cents={charges.totalDue} /></strong></dd>
          </>
        )}
      </dl>
      {estimate && charges && outstanding > 0 && (
        <p className="muted" data-testid="charges-estimation">
          Estimation, valable si votre client est commerçant : confirmez son statut ci-dessous pour un décompte exact.
        </p>
      )}
    </>
  );
}
