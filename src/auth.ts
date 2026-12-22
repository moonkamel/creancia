import NextAuth from 'next-auth';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { prisma } from '@/server/db';
import { sendMail } from '@/server/mailer';

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma),
  session: { strategy: 'database' },
  pages: { signIn: '/connexion', verifyRequest: '/connexion/verifier' },
  providers: [
    {
      id: 'email',
      type: 'email',
      name: 'E-mail',
      from: 'Créancia <connexion@creancia.fr>',
      maxAge: 24 * 60 * 60,
      options: {},
      async sendVerificationRequest({ identifier, url }) {
        await sendMail({
          to: identifier,
          subject: 'Votre lien de connexion à Créancia',
          text: `Bonjour,\n\nVoici votre lien de connexion à Créancia (valable 24 heures) :\n${url}\n\nSi vous n'avez rien demandé, ignorez ce message.`,
          html: `<p>Bonjour,</p><p><a href="${url}">Se connecter à Créancia</a> (lien valable 24 heures).</p><p>Si vous n'avez rien demandé, ignorez ce message.</p>`,
        });
      },
    },
  ],
});
