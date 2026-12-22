import type { ReactNode } from 'react';

/** Un sujet de réglage : titre à gauche sur grand écran, au-dessus sur téléphone. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="section">
      <h2>{title}</h2>
      <div className="card stack">{children}</div>
    </div>
  );
}
