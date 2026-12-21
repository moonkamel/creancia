'use client';

import { useState } from 'react';

export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="row">
      <button
        type="button"
        className="secondary"
        onClick={async () => {
          await navigator.clipboard.writeText(url).catch(() => undefined);
          setCopied(true);
        }}
      >
        {copied ? 'Lien copié' : "Copier le lien de l'espace client"}
      </button>
      <input readOnly value={url} aria-label="Lien de l'espace client" onFocus={(e) => e.currentTarget.select()} className="grow" />
    </div>
  );
}
