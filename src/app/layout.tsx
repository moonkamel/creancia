import type { Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/geist/wght.css';
import { currentRole, getSession } from '@/server/session';
import { TopNav } from './TopNav';
import './globals.css';

export const metadata = { title: 'Créancia', description: 'Vos factures payées, sans y passer vos soirées.' };
export const viewport: Viewport = { themeColor: '#f5f5f6', viewportFit: 'cover' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const signedIn = !!(await getSession())?.user;
  return (
    <html lang="fr">
      <body>
        <TopNav signedIn={signedIn} role={signedIn ? await currentRole() : null} />
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
