import { Company } from '@/components/Company';
import { Submit } from '@/components/Submit';
import { todayParis } from '@/domain/dates';
import { ROLE_LABELS } from '@/domain/roles';
import type { Organisation } from '@/generated/prisma/client';
import { formatDate } from '@/lib/format';
import { getBankProvider } from '@/server/bank/bridge';
import { prisma } from '@/server/db';
import { SMS_MONTHLY_LIMIT, smsSentLately } from '@/server/sms/send';
import { getSmsTransport } from '@/server/sms/transport';
import {
  connectBankAction, disconnectBankAction, disconnectInvoicingAction, disconnectLettersAction, removeMemberAction, revokeInvitationAction, setSmsAction,
} from './actions';
import { InviteForm, SecretForm, SyncNow } from './ConnectionForms';

const when = (d: Date) => `${new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long', timeStyle: 'short' }).format(d)}`;

export async function Invoicing({ orgId }: { orgId: string }) {
  const link = await prisma.invoicingLink.findUnique({ where: { organisationId: orgId } });
  if (!link) {
    return (
      <>
        <p>Connectez Pennylane : vos factures et vos clients arrivent seuls, et une facture réglée n&apos;est plus relancée.</p>
        <details>
          <summary>Où trouver le jeton ?</summary>
          <ol className="stack-tight">
            <li>Dans Pennylane, ouvrez les paramètres de votre entreprise, puis la partie consacrée à l&apos;API et aux développeurs.</li>
            <li>Créez un jeton d&apos;accès avec la seule lecture des factures clients et des clients. Créancia ne modifie rien chez Pennylane.</li>
            <li>Copiez-le ici. Il est enregistré chiffré et n&apos;est plus jamais affiché.</li>
          </ol>
        </details>
        <p className="callout">Avant de connecter, vérifiez que les règlements sont à jour dans Pennylane : une facture qui y paraît impayée sera relancée comme les autres, après l&apos;annonce de la veille.</p>
        <SecretForm kind="facturation" orgId={orgId} />
      </>
    );
  }
  return (
    <>
      <p><strong>Pennylane est connecté.</strong> {link.syncedAt ? `Dernière lecture : ${when(link.syncedAt)}. ` : ''}Vos factures sont relues toutes les heures, de 7 h à 19 h.</p>
      {link.error && <p role="alert" className="error">{link.error}</p>}
      {link.error && <SecretForm kind="facturation" orgId={orgId} />}
      <SyncNow orgId={orgId} />
      <form action={disconnectInvoicingAction}><Company id={orgId} /><Submit className="quiet">Déconnecter Pennylane</Submit></form>
    </>
  );
}

export async function Bank({ orgId, notice }: { orgId: string; notice?: string }) {
  if (!getBankProvider()) return <p className="muted">La connexion bancaire n&apos;est pas disponible sur ce serveur. Notez les virements reçus sur la fiche de chaque facture.</p>;
  const link = await prisma.bankLink.findUnique({ where: { organisationId: orgId } });
  const connected = !!link?.connectedAt;
  return (
    <>
      {notice === 'ok' && <p role="status">Votre connexion bancaire est active. Les virements reçus sont lus toutes les heures.</p>}
      {notice === 'deconnectee' && <p role="status">Compte bancaire déconnecté, vos données ont été effacées chez le prestataire. Les paiements déjà rattachés à vos factures restent, avec leur libellé.</p>}
      {notice === 'annulee' && <p role="alert" className="error">La connexion n&apos;est pas allée au bout. Vous pouvez recommencer.</p>}
      {notice === 'indisponible' && <p role="alert" className="error">Le service bancaire ne répond pas : réessayez dans quelques minutes.</p>}
      {connected ? (
        <>
          <p><strong>Connecté, en lecture seule.</strong> {link.syncedAt ? `Compte à jour au ${when(link.syncedAt)}.` : 'Première lecture en cours.'}</p>
          {(link.reconnectItem || link.error) && (
            <p className="callout">{link.reconnectItem ? 'Votre banque demande une nouvelle autorisation. ' : 'La dernière lecture a échoué. '}Au bout de 48 heures sans lecture, les relances attendent, pour ne jamais relancer un client qui a payé.</p>
          )}
        </>
      ) : (
        <>
          <p>Créancia repère les virements de vos clients et arrête aussitôt les relances. En cas de doute, il vous demande.</p>
          <ul className="muted small">
            <li>Lecture seule : aucun virement ne peut être fait.</li>
            <li>La connexion passe par Bridge, prestataire agréé. Vos identifiants bancaires ne nous sont jamais transmis.</li>
            <li>Nous n&apos;enregistrons que les virements qui concernent peut-être vos factures. Si vous en écartez un, son libellé est effacé.</li>
          </ul>
        </>
      )}
      <form action={connectBankAction}><Company id={orgId} /><Submit className={connected && !link.reconnectItem ? 'secondary' : undefined}>{link?.reconnectItem ? 'Autoriser de nouveau' : connected ? 'Connecter une autre banque' : 'Connecter ma banque'}</Submit></form>
      {connected && <form action={disconnectBankAction}><Company id={orgId} /><Submit className="quiet">Déconnecter ma banque</Submit></form>}
    </>
  );
}

export async function Sms({ org }: { org: Organisation }) {
  if (!getSmsTransport()) return <p className="muted">Les SMS ne sont pas disponibles sur ce serveur.</p>;
  const used = org.smsEnabled ? await smsSentLately(org.id, new Date()) : 0;
  return (
    <>
      <p>Si une relance par e-mail reste sans effet pendant deux jours, un SMS la rappelle à votre client, avec le lien pour payer ou vous répondre.</p>
      <p className="muted small">
        Du lundi au vendredi, de 10 h à 18 h, hors jours fériés. Un SMS par semaine et par client au plus, {SMS_MONTHLY_LIMIT} par mois pour votre entreprise.
        Il faut son numéro de mobile sur sa fiche.
      </p>
      {org.smsEnabled && <p><strong>Activés.</strong> {used} SMS sur les 30 derniers jours.</p>}
      <form action={setSmsAction.bind(null, !org.smsEnabled)}><Company id={org.id} /><Submit className={org.smsEnabled ? 'secondary' : undefined}>{org.smsEnabled ? 'Désactiver les SMS' : 'Activer les SMS'}</Submit></form>
    </>
  );
}

export function Letters({ org }: { org: Organisation }) {
  return org.letterKeyEnc ? (
    <>
      <p><strong>MySendingBox est connecté.</strong> Depuis une facture en retard, vous pouvez envoyer une mise en demeure en recommandé. Le prix est affiché avant chaque envoi, et rien ne part sans votre accord.</p>
      <form action={disconnectLettersAction}><Company id={org.id} /><Submit className="quiet">Retirer la clé MySendingBox</Submit></form>
    </>
  ) : (
    <>
      <p>Envoyez une mise en demeure en recommandé avec avis de réception sans vous déplacer. MySendingBox l&apos;imprime et la poste ; les preuves rejoignent le dossier de la facture.</p>
      <p className="muted small">Il vous faut un compte MySendingBox : chaque lettre y est facturée directement, en plus de Créancia. Une clé qui commence par « test_ » permet d&apos;essayer sans rien poster.</p>
      <SecretForm kind="courrier" orgId={org.id} />
      <p className="muted small">Sans compte, vous pouvez télécharger la lettre depuis la facture et la poster vous-même.</p>
    </>
  );
}

export async function Access({ orgId, userId }: { orgId: string; userId: string }) {
  const [members, invitations] = await Promise.all([
    prisma.membership.findMany({ where: { organisationId: orgId }, include: { user: { select: { email: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.invitation.findMany({ where: { organisationId: orgId, acceptedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'asc' } }),
  ]);
  return (
    <>
      <ul className="installments" data-testid="membres">
        {members.map((m) => (
          <li key={m.id} className="row-between">
            <span className="break-anywhere">{m.user.email}{m.userId === userId && ' (vous)'}</span>
            <span className="row">
              <span className="chip">{ROLE_LABELS[m.role]}</span>
              {m.role !== 'DIRIGEANT' && <form action={removeMemberAction.bind(null, m.userId)}><Company id={orgId} /><Submit className="quiet">Retirer l&apos;accès</Submit></form>}
            </span>
          </li>
        ))}
        {invitations.map((i) => (
          <li key={i.id} className="row-between">
            <span className="break-anywhere">{i.email}<br /><span className="muted small">Invitation en attente jusqu&apos;au {formatDate(todayParis(i.expiresAt))}</span></span>
            <span className="row">
              <span className="chip">{ROLE_LABELS[i.role]}</span>
              <form action={revokeInvitationAction.bind(null, i.id)}><Submit className="quiet">Annuler</Submit></form>
            </span>
          </li>
        ))}
      </ul>
      <details>
        <summary>Inviter un collègue ou votre comptable</summary>
        <InviteForm orgId={orgId} />
      </details>
    </>
  );
}
