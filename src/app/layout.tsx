import Link from 'next/link';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata = { title: 'Créancia', description: 'Vos factures payées, sans y passer vos soirées.' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <nav className="topnav container">
          <Link href="/"><strong>Créancia</strong></Link>
          <span className="row">
            <Link href="/relances">Relances</Link>
            <Link href="/reglages">Réglages</Link>
          </span>
        </nav>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
