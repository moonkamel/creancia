import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="card narrow empty">
      <h1>Page introuvable</h1>
      <p className="muted">Cette page n&apos;existe pas, ou n&apos;existe plus.</p>
      <Link className="button" href="/">Aller au tableau de bord</Link>
    </section>
  );
}
