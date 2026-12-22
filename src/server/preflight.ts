import { missingSemester } from '@/domain/official-rates';
import type { ISODate, RatePeriod } from '@/domain/types';

export interface SetupFacts {
  now: Date;
  today: ISODate;
  rates: RatePeriod[];
  activeBailiffs: number;
  /** Dernier passage terminé du planificateur (réception des factures, chaque minute). */
  workerSeenAt: Date | null;
  uploadsWritable: boolean;
}

export interface SetupCheck {
  level: 'OK' | 'ATTENTION' | 'BLOQUANT';
  text: string;
}

const WORKER_SILENCE_MS = 10 * 60_000;
const domainOf = (email: string) => email.split('@')[1]?.trim().toLowerCase() ?? '';

/** Contrôles avant d'ouvrir le service à une vraie entreprise. N'affiche jamais la valeur d'un secret. */
export function checkSetup(env: Record<string, string | undefined>, f: SetupFacts): SetupCheck[] {
  const checks: SetupCheck[] = [];
  const get = (name: string) => env[name]?.trim() ?? '';
  const check = (ok: boolean, level: 'ATTENTION' | 'BLOQUANT', good: string, bad: string) =>
    checks.push(ok ? { level: 'OK', text: good } : { level, text: bad });

  const secret = get('AUTH_SECRET');
  check(secret.length >= 32 && !secret.startsWith('à-générer'), 'BLOQUANT', 'AUTH_SECRET défini', 'AUTH_SECRET : générez-le avec « openssl rand -base64 32 »');
  const url = get('AUTH_URL');
  check(/^https:\/\//.test(url) && !url.includes('localhost'), 'BLOQUANT', 'AUTH_URL en https', "AUTH_URL : mettez l'adresse publique en https, elle figure dans tous les e-mails");

  check(get('MAIL_TRANSPORT') === 'brevo', 'BLOQUANT', 'E-mails envoyés par Brevo', "MAIL_TRANSPORT : « brevo » est nécessaire, sinon aucun e-mail ne part");
  check(get('BREVO_API_KEY') !== '', 'BLOQUANT', 'BREVO_API_KEY définie', 'BREVO_API_KEY manquante');
  check(domainOf(get('MAIL_FROM')) !== '', 'BLOQUANT', "MAIL_FROM définie", "MAIL_FROM : indiquez l'adresse d'expédition, sur un domaine authentifié chez Brevo");
  check(get('BREVO_WEBHOOK_TOKEN').length >= 20, 'BLOQUANT', 'BREVO_WEBHOOK_TOKEN défini', 'BREVO_WEBHOOK_TOKEN : 20 caractères au moins ; sans lui, aucune preuve de réception ni alerte de rejet');
  check(get('CREANCIA_ALLOW_FILE_MAILER') !== '1', 'BLOQUANT', 'E-mails jamais écrits sur disque', 'CREANCIA_ALLOW_FILE_MAILER : à retirer, réservé aux tests');
  check(get('CREANCIA_BODACC') !== 'off', 'BLOQUANT', 'Contrôle BODACC actif', 'CREANCIA_BODACC : à retirer, réservé aux tests');
  check(!get('CREANCIA_TODAY') && !get('CREANCIA_ALLOW_FIXED_TODAY'), 'BLOQUANT', 'Date réelle', 'CREANCIA_TODAY et CREANCIA_ALLOW_FIXED_TODAY : à retirer, réservées aux tests');

  const inbound = get('INBOUND_DOMAIN').toLowerCase();
  if (inbound) check(inbound !== domainOf(get('MAIL_FROM')), 'BLOQUANT', 'Domaine de réception distinct', "INBOUND_DOMAIN : Brevo exige un domaine différent de celui d'envoi (un sous-domaine convient)");
  else checks.push({ level: 'ATTENTION', text: 'INBOUND_DOMAIN vide : pas de réception des factures par e-mail' });

  const stripe = get('STRIPE_SECRET_KEY');
  if (stripe) {
    check(get('STRIPE_WEBHOOK_SECRET') !== '', 'BLOQUANT', 'STRIPE_WEBHOOK_SECRET défini', 'STRIPE_WEBHOOK_SECRET manquant : les paiements ne seraient pas signalés à temps');
    check(!/^(sk|rk)_test_/.test(stripe), 'ATTENTION', 'Stripe en mode réel', 'STRIPE_SECRET_KEY : clé de test, aucun paiement réel');
  } else checks.push({ level: 'ATTENTION', text: 'STRIPE_SECRET_KEY vide : paiement par virement seulement' });
  const [bridgeId, bridgeSecret] = [get('BRIDGE_CLIENT_ID'), get('BRIDGE_CLIENT_SECRET')];
  if (bridgeId || bridgeSecret) check(!!bridgeId && !!bridgeSecret, 'BLOQUANT', 'Connexion bancaire configurée', 'BRIDGE_CLIENT_ID et BRIDGE_CLIENT_SECRET : renseignez les deux ou aucun');
  const sms = get('SMS_TRANSPORT');
  if (sms) check(sms === 'brevo', 'BLOQUANT', 'SMS envoyés par Brevo', 'SMS_TRANSPORT : « brevo », ou vide pour désactiver les SMS');
  check(get('ANTHROPIC_API_KEY') !== '', 'ATTENTION', 'ANTHROPIC_API_KEY définie', 'ANTHROPIC_API_KEY vide : factures à saisir à la main, modèles envoyés tels quels');
  check(get('INSEE_API_KEY') !== '', 'ATTENTION', 'INSEE_API_KEY définie', "INSEE_API_KEY vide : informations de l'entreprise à saisir à la main");

  const uploads = get('UPLOAD_DIR');
  check(f.uploadsWritable, 'BLOQUANT', 'Dossier des pièces accessible', "UPLOAD_DIR : dossier absent ou impossible à écrire");
  check(uploads.startsWith('/'), 'ATTENTION', 'UPLOAD_DIR absolu', 'UPLOAD_DIR : préférez un chemin absolu, sur un disque conservé et sauvegardé');
  const missing = missingSemester(f.rates, f.today);
  check(!missing, 'BLOQUANT', 'Taux de référence à jour', `Taux du semestre du ${missing} incomplets : src/domain/official-rates.ts, puis « npm run db:seed »`);
  check(f.activeBailiffs > 0, 'ATTENTION', `${f.activeBailiffs} commissaire(s) de justice`, 'Aucun commissaire de justice : aucun dossier ne pourra être transmis');
  const alive = f.workerSeenAt !== null && f.now.getTime() - f.workerSeenAt.getTime() < WORKER_SILENCE_MS;
  check(alive, 'BLOQUANT', 'Planificateur actif', 'Planificateur : aucun passage depuis 10 minutes, lancez « npm run worker »');
  return checks;
}
