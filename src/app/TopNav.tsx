'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** Navigation de l'entreprise ; absente de l'espace du client débiteur. */
export function TopNav() {
  const pathname = usePathname();
  if (pathname?.startsWith('/d/')) {
    return <div className="topnav container"><span className="muted small">Espace de paiement sécurisé · Créancia</span></div>;
  }
  return (
    <nav className="topnav container">
      <Link href="/"><strong>Créancia</strong></Link>
      <span className="row">
        <Link href="/relances">Relances</Link>
        <Link href="/reglages">Réglages</Link>
      </span>
    </nav>
  );
}
