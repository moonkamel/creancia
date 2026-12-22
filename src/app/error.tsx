'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="card narrow empty">
      <h1>Cette page n&apos;a pas pu s&apos;afficher</h1>
      <p className="muted">Réessayez dans un instant. Si vous veniez d&apos;enregistrer quelque chose, vérifiez que c&apos;est bien pris en compte.</p>
      <button type="button" onClick={reset}>Réessayer</button>
    </section>
  );
}
