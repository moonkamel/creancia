import type { Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/geist/wght.css';
import { TopNav } from './TopNav';
import './globals.css';

export const metadata = { title: 'Créancia', description: 'Vos factures payées, sans y passer vos soirées.' };
export const viewport: Viewport = { themeColor: '#f5f5f6', viewportFit: 'cover' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <TopNav />
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
