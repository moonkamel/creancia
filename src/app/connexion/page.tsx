import { signIn } from '@/auth';

export const metadata = { title: 'Connexion — Créancia' };

export default function ConnexionPage() {
  async function envoyerLien(formData: FormData) {
    'use server';
    await signIn('email', { email: String(formData.get('email') ?? '').trim().toLowerCase(), redirectTo: '/' });
  }

  return (
    <section className="card narrow">
      <h1>Connexion</h1>
      <p>Recevez un lien de connexion par e-mail. Pas de mot de passe à retenir.</p>
      <form action={envoyerLien} className="stack">
        <label htmlFor="email">Votre adresse e-mail</label>
        <input id="email" name="email" type="email" required autoComplete="email" />
        <button type="submit">Recevoir mon lien de connexion</button>
      </form>
    </section>
  );
}
