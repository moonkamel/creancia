'use client';

import type { ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

/** Bouton d'envoi : se bloque et le montre pendant l'enregistrement, pour éviter les doubles clics. */
export function Submit({ children, className }: { children: ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {children}
    </button>
  );
}
