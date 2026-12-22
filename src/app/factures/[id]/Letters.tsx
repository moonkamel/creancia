import { todayParis } from '@/domain/dates';
import type { Letter } from '@/generated/prisma/client';
import { formatDate } from '@/lib/format';
import { LETTER_LABELS } from '@/server/letters/letters';

const CHIP: Partial<Record<Letter['status'], string>> = { DISTRIBUE: ' stage-SOLDEE', RETOURNE: ' stage-LITIGE', ECHEC: ' stage-LITIGE' };

export function Letters({ letters }: { letters: Letter[] }) {
  if (letters.length === 0) return null;
  return (
    <div className="card stack" data-testid="recommandes">
      <h2>Courrier recommandé</h2>
      <ul className="messages">
        {letters.map((l) => (
          <li key={l.id}>
            <span className="row">
              <strong>Mise en demeure</strong> <span className={`chip${CHIP[l.status] ?? ''}`}>{LETTER_LABELS[l.status]}</span>
              {l.test && <span className="chip">Essai, non posté</span>}
              <span className="muted">commandée le {formatDate(todayParis(l.createdAt))}</span>
            </span>
            {l.trackingNumber && <span className="muted small">Numéro de suivi : {l.trackingNumber}</span>}
            {l.receiptProof ? <span className="muted small">Preuve de dépôt et avis de réception ajoutés au dossier.</span> : l.filingProof ? <span className="muted small">Preuve de dépôt ajoutée au dossier.</span> : null}
            {l.error && <span className="error">{l.error}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
