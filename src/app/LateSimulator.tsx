'use client';

import { useId, useState } from 'react';
import { formatCents } from '@/components/Money';
import { addYears, isValidISODate } from '@/domain/dates';
import { OFFICIAL_RATES } from '@/domain/official-rates';
import { computeLateCharges, type LateCharges } from '@/domain/penalties';
import { DEFAULT_STEPS } from '@/domain/scenario';
import type { ISODate } from '@/domain/types';

const MAX_CENTS = 1_000_000_000;

function toCents(text: string): number | null {
  const clean = text.replace(/[\s€]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean) * 100);
  return cents > 0 && cents <= MAX_CENTS ? cents : null;
}

function evaluate(amount: string, dueDate: ISODate, today: ISODate): LateCharges | string {
  const amountTtc = toCents(amount);
  if (amountTtc === null) return 'Indiquez un montant, par exemple 2 400.';
  if (!isValidISODate(dueDate)) return "Indiquez la date d'échéance.";
  if (dueDate >= today) return "Cette facture n'est pas encore en retard. C'est le bon moment pour programmer un rappel.";
  if (dueDate < addYears(today, -5)) return 'Après cinq ans, une facture ne peut en général plus être réclamée en justice.';
  try {
    return computeLateCharges({ amountTtc, dueDate, asOf: today, payments: [], debtorCommercant: 'OUI', contractRatePct: null, rates: OFFICIAL_RATES });
  } catch {
    return 'Le taux officiel de ce semestre est attendu : le calcul revient dès sa parution.';
  }
}

const days = (n: number) => `${n} jour${n > 1 ? 's' : ''}`;

/** Le même calcul que dans l'application, ouvert à tous. Rien n'est envoyé ni enregistré. */
export function LateSimulator({ today, initialDueDate }: { today: ISODate; initialDueDate: ISODate }) {
  const id = useId();
  const [amount, setAmount] = useState('4 800');
  const [dueDate, setDueDate] = useState(initialDueDate);
  const r = evaluate(amount, dueDate, today);
  const sent = typeof r === 'string' ? 0 : DEFAULT_STEPS.filter((s) => s.offsetDays <= r.daysLate).length;

  return (
    <div className="lp-sim" data-testid="simulateur">
      <h2>Combien vous doit-on vraiment ?</h2>
      <div className="lp-sim-fields">
        <div className="field">
          <label htmlFor={`${id}m`}>Montant de la facture</label>
          <span className="lp-euro"><input id={`${id}m`} inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} /></span>
        </div>
        <div className="field">
          <label htmlFor={`${id}d`}>Date d’échéance</label>
          <input id={`${id}d`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
      </div>
      <div className="lp-result" role="status">
        {typeof r === 'string' ? <p>{r}</p> : (
          <>
            <span>À réclamer aujourd’hui</span>
            <span className="lp-total money">{formatCents(r.totalDue)}</span>
          </>
        )}
      </div>
      {typeof r !== 'string' && (
        <>
          <dl className="breakdown">
            <dt>Facture</dt><dd>{formatCents(r.outstanding)}</dd>
            <dt>Pénalités, {days(r.daysLate)} de retard</dt><dd>{formatCents(r.penalties)}</dd>
            <dt>Indemnité légale</dt><dd>{formatCents(r.indemnity)}</dd>
          </dl>
          <p className="muted small">
            Avec Créancia, {sent > 1 ? `${sent} messages seraient déjà prêts ou partis` : 'le premier rappel serait déjà parti'}. Estimation entre commerçants, sans taux particulier dans vos conditions de vente.
          </p>
        </>
      )}
    </div>
  );
}
