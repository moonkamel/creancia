'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Money } from '@/components/Money';
import { Icon } from '@/components/Icon';
import { ProofDots } from '@/components/ProofDots';
import { filterInvoices, type InvoiceFilter, type Stage } from '@/domain/overview';

export interface InvoiceRow {
  id: string;
  clientName: string;
  number: string;
  stage: Stage;
  stageLabel: string;
  cents: number;
  /** « En retard de 12 jours », « Échéance le… ». */
  when: string;
  dots: number;
  chargesError: string | null;
}

const FILTERS: Array<[InvoiceFilter, string]> = [['TOUTES', 'Toutes'], ['RETARD', 'À recouvrer'], ['A_VENIR', 'À venir'], ['SOLDEE', 'Soldées']];

/** Liste des factures ; le filtre agit sur place, sans recharger la page. */
export function InvoiceList({ rows }: { rows: InvoiceRow[] }) {
  const [filter, setFilter] = useState<InvoiceFilter>('TOUTES');
  const [query, setQuery] = useState('');
  const shown = filterInvoices(rows, filter, query);
  return (
    <>
      <div className="toolbar">
        <div className="search">
          <Icon name="search" />
          <input type="search" aria-label="Rechercher un client ou un numéro" placeholder="Client ou numéro" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="tabs" role="group" aria-label="Filtrer les factures">
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {label} <span className="num">{filterInvoices(rows, key, '').length}</span>
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="card muted" role="note">Aucune facture ne correspond.</p>
      ) : (
        <ul className="list">
          {shown.map((v) => (
            <li key={v.id} data-testid="invoice-row">
              <Link className="item" href={`/factures/${v.id}`}>
                <span className="stack-tight">
                  <span className="item-title">{v.clientName}</span>
                  <span className="muted small">{v.number} · {v.when}</span>
                </span>
                <span className="item-side">
                  <Money cents={v.cents} />
                  <span className="row">
                    {v.stage !== 'A_VENIR' && v.stage !== 'SOLDEE' && <ProofDots dots={v.dots} />}
                    <span className={`chip stage-${v.stage}`}>{v.stageLabel}</span>
                  </span>
                  {v.chargesError && <span className="chip stage-LITIGE" title={v.chargesError}>Taux manquant</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
