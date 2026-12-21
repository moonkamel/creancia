import type { ReactNode } from 'react';
import './globals.css';

export const metadata = { title: 'Créancia', description: 'Vos factures payées, sans y passer vos soirées.' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
