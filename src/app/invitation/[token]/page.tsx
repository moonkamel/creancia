import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { signIn, signOut } from '@/auth';
import { Submit } from '@/components/Submit';
import { ROLE_HELP, ROLE_LABELS } from '@/domain/roles';
import { acceptInvitation, findInvitation } from '@/server/members';
import { getSession, requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Invitation — Créancia', robots: { index: false }, referrer: 'no-referrer' };

export default async function InvitationPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ erreur?: string }> }) {
  const { token } = await params;
  const { erreur } = await searchParams;
  const invitation = await findInvitation(token);
  if (!invitation) {
    return (
      <section className="card narrow stack">
        <h1>Cette invitation n&apos;est plus valable</h1>
        <p>Elle a déjà servi, a été annulée ou a plus de 7 jours. Demandez-en une nouvelle à la personne qui vous a invité.</p>
      </section>
    );
  }
  const email = (await getSession())?.user?.email?.toLowerCase() ?? null;
  const here = `/invitation/${token}`;

  async function accept() {
    'use server';
    const error = await acceptInvitation(token, await requireUser());
    redirect(error ? `${here}?erreur=${encodeURIComponent(error)}` : '/');
  }
  async function sendLink() {
    'use server';
    // L'adresse vient de l'invitation, pas du visiteur : seul son destinataire reçoit le lien.
    const i = await findInvitation(token);
    if (!i) redirect(here);
    await signIn('email', { email: i.email, redirectTo: here });
  }
  async function change() {
    'use server';
    await signOut({ redirectTo: here });
  }

  return (
    <section className="card narrow stack">
      <h1>{invitation.organisation.name} vous donne accès à ses factures</h1>
      <p><strong>{ROLE_LABELS[invitation.role]}.</strong> {invitation.role === 'DIRIGEANT' ? '' : ROLE_HELP[invitation.role]}</p>
      {erreur && <p role="alert" className="error">{erreur.slice(0, 200)}</p>}
      {email === invitation.email ? (
        <form action={accept}><Submit>Accepter l&apos;invitation</Submit></form>
      ) : email ? (
        <form action={change} className="stack">
          <p>Cette invitation est destinée à {invitation.email}, et vous êtes connecté avec {email}.</p>
          <Submit>Changer d&apos;adresse</Submit>
        </form>
      ) : (
        <form action={sendLink} className="stack">
          <p>Recevez un lien de connexion à l&apos;adresse {invitation.email}, puis acceptez l&apos;invitation.</p>
          <Submit>Recevoir mon lien de connexion</Submit>
        </form>
      )}
    </section>
  );
}
