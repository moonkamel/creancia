import { Money } from '@/components/Money';
import { Submit } from '@/components/Submit';
import { formatDate } from '@/lib/format';
import { detachPaymentAction } from './actions';

const SOURCES: Record<string, string> = {
  MANUEL: 'noté à la main', IMPORT: 'indiqué dans le fichier importé', STRIPE: 'en ligne', BANQUE: 'virement reçu', FACTURATION: 'signalé par Pennylane', AVOIR: 'avoir dans Pennylane',
};

interface Row {
  id: string;
  invoiceId: string;
  date: string;
  amount: number;
  source: string;
  bankTransaction: { label: string } | null;
}

export function Payments({ payments, follow }: { payments: Row[]; follow: boolean }) {
  if (payments.length === 0) return null;
  return (
    <div className="card stack" data-testid="paiements">
      <h2>Paiements</h2>
      <ul className="installments">
        {payments.map((p) => (
          <li key={p.id} className="stack-tight">
            <span className="row-between"><strong><Money cents={p.amount} /></strong><span className="muted small">{formatDate(p.date)}, {SOURCES[p.source] ?? p.source}</span></span>
            {p.bankTransaction && <span className="muted small break-anywhere">{p.bankTransaction.label}</span>}
            {follow && p.source === 'BANQUE' && (
              <form action={detachPaymentAction.bind(null, p.invoiceId, p.id)}><Submit className="linkish small">Ce virement ne concerne pas cette facture</Submit></form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
