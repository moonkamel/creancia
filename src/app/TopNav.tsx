'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from '@/components/Icon';

const ITEMS: Array<{ href: string; label: string; icon: IconName; match: RegExp }> = [
  { href: '/', label: 'Accueil', icon: 'home', match: /^\/($|factures\/(?!a-verifier))/ },
  { href: '/import', label: 'Ajouter', icon: 'plus', match: /^\/(import|factures\/a-verifier)/ },
  { href: '/relances', label: 'Relances', icon: 'send', match: /^\/relances/ },
  { href: '/reglages', label: 'Réglages', icon: 'settings', match: /^\/reglages/ },
];

function Mark() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
      <rect width="26" height="26" rx="8" fill="var(--brand)" />
      <path d="M18 9.2A6 6 0 1 0 18 16.8" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="18.4" cy="13" r="1.7" fill="#fff" />
    </svg>
  );
}

/** Navigation de l'entreprise ; réduite à la marque sur les pages ouvertes sans compte. */
export function TopNav({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname() ?? '/';
  if (pathname === '/' && !signedIn) {
    return (
      <header className="lp-head">
        <span className="brand"><Mark /> <strong>Créancia</strong></span>
        <Link className="button" href="/connexion">Se connecter</Link>
      </header>
    );
  }
  if (/^\/(d|v|k|connexion|demarrage|invitation)(\/|$)/.test(pathname)) {
    return (
      <header className="brandbar">
        <Mark /> <strong>Créancia</strong>
        {pathname.startsWith('/d/') && <span className="muted small">Espace de paiement sécurisé</span>}
      </header>
    );
  }
  return (
    <header className="nav">
      <Link href="/" className="brand"><Mark /> <strong>Créancia</strong></Link>
      <nav aria-label="Navigation principale">
        {ITEMS.map((i) => (
          <Link key={i.href} href={i.href} aria-current={i.match.test(pathname) ? 'page' : undefined}>
            <Icon name={i.icon} size={22} />
            <span>{i.label}</span>
          </Link>
        ))}
      </nav>
    </header>
  );
}
