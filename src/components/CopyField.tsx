'use client';

import { useState } from 'react';

/** Valeur à copier : bouton, et champ sélectionnable si le presse-papiers est refusé. */
export function CopyField({ value, label, button, done }: { value: string; label: string; button: string; done: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="row">
      <button
        type="button"
        className="secondary"
        onClick={async () => {
          await navigator.clipboard.writeText(value).catch(() => undefined);
          setCopied(true);
        }}
      >
        {copied ? done : button}
      </button>
      <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} className="grow" />
    </div>
  );
}
