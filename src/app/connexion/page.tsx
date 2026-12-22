import { signIn } from '@/auth';
import { Submit } from '@/components/Submit';

export const metadata = { title: 'Connexion — Créancia' };

export default function ConnexionPage() {
  async function envoyerLien(formData: FormData) {
    'use server';
    await signIn('email', { email: String(formData.get('email') ?? '').trim().toLowerCase(), redirectTo: '/' });
  }

  return (
    <section className="card narrow stack">
      <h1>Connexion ou inscription</h1>
      <p className="muted">Recevez un lien par e-mail, que vous ayez déjà un compte ou non. Pas de mot de passe à retenir.</p>
      <form action={envoyerLien} className="stack">
        <div className="field">
        <label htmlFor="email">Votre adresse e-mail</label>
        <input id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <Submit>Recevoir mon lien de connexion</Submit>
      </form>
    </section>
  );
}
