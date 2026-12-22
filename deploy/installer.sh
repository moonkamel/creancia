#!/usr/bin/env bash
# Installe Créancia sur un serveur Ubuntu 24.04 neuf : sudo bash deploy/installer.sh
# Peut être relancé : les réglages (.env) et les données existants sont conservés.
. "$(dirname "$0")/commun.sh"

if ! docker compose version >/dev/null 2>&1; then
  echo "Installation de Docker…"
  apt-get update -q
  apt-get install -y -q docker.io docker-compose-v2
fi
for outil in gpg cron ufw; do command -v "$outil" >/dev/null || MANQUANTS="${MANQUANTS:-} $outil"; done
[ -z "${MANQUANTS:-}" ] || { apt-get update -q; apt-get install -y -q $MANQUANTS; }

demander() { # nom, question, obligatoire (oui/non), secret (oui/non)
  local valeur=""
  while :; do
    if [ "$4" = oui ]; then read -rsp "$2 : " valeur; echo; else read -rp "$2 : " valeur; fi
    case "$valeur" in *\'*) echo "Le caractère ' n'est pas accepté."; continue ;; esac
    [ -n "$valeur" ] || [ "$3" = non ] && break
    echo "Réponse obligatoire."
  done
  printf -v "$1" '%s' "$valeur"
}

if [ ! -f "$RACINE/.env" ]; then
  echo "Réglages (la saisie des clés reste invisible ; Entrée pour passer une clé facultative)"
  demander DOMAINE "Adresse du site, sans https (ex. app.exemple.fr)" oui non
  demander MAIL_FROM "Adresse d'expédition des e-mails, authentifiée chez Brevo" oui non
  demander BREVO_API_KEY "Clé d'API Brevo" oui oui
  demander INBOUND_DOMAIN "Sous-domaine de réception des factures (facultatif)" non non
  demander INSEE_API_KEY "Clé INSEE (facultative)" non oui
  demander ANTHROPIC_API_KEY "Clé Anthropic (facultative, sans elle aucune IA)" non oui
  demander STRIPE_SECRET_KEY "Clé secrète Stripe (facultative, commencer par sk_test_…)" non oui
  demander STRIPE_WEBHOOK_SECRET "Secret du webhook Stripe (facultatif)" non oui
  demander BRIDGE_CLIENT_ID "Identifiant client Bridge, pour lire les comptes bancaires (facultatif)" non non
  demander BRIDGE_CLIENT_SECRET "Secret client Bridge (facultatif)" non oui
  PROVISOIRE="$(mktemp "$RACINE/.env.XXXXXX")"
  cat > "$PROVISOIRE" <<FIN
DOMAINE='$DOMAINE'
AUTH_URL='https://$DOMAINE'
AUTH_SECRET='$(openssl rand -base64 32)'
POSTGRES_PASSWORD='$(openssl rand -hex 24)'
MAIL_TRANSPORT='brevo'
MAIL_FROM='$MAIL_FROM'
BREVO_API_KEY='$BREVO_API_KEY'
BREVO_WEBHOOK_TOKEN='$(openssl rand -hex 32)'
INBOUND_DOMAIN='$INBOUND_DOMAIN'
INSEE_API_KEY='$INSEE_API_KEY'
ANTHROPIC_API_KEY='$ANTHROPIC_API_KEY'
STRIPE_SECRET_KEY='$STRIPE_SECRET_KEY'
STRIPE_WEBHOOK_SECRET='$STRIPE_WEBHOOK_SECRET'
BRIDGE_CLIENT_ID='$BRIDGE_CLIENT_ID'
BRIDGE_CLIENT_SECRET='$BRIDGE_CLIENT_SECRET'
# SMS de relance : mettre « brevo » après avoir acheté des crédits SMS chez Brevo.
SMS_TRANSPORT=''
BACKUP_PASSPHRASE='$(openssl rand -hex 32)'
# Copie hors du serveur (facultative) : destination rclone, par exemple « ovh:creancia-sauvegardes ».
BACKUP_REMOTE=''
FIN
  mv "$PROVISOIRE" "$RACINE/.env"
fi

DOMAINE="$(reglage DOMAINE)"
IP="$(getent ahosts "$DOMAINE" | awk '{print $1; exit}' || true)"
if [ -z "$IP" ] || ! hostname -I | tr ' ' '\n' | grep -qxF "$IP"; then
  echo "ATTENTION : $DOMAINE ne pointe pas vers ce serveur (trouvé : ${IP:-rien}). Le https ne marchera qu'une fois l'adresse corrigée."
fi

# Mémoire de secours : la construction du site peut dépasser 4 Go.
if [ "$(free -m | awk '/^Mem/{print $2}')" -lt 6000 ] && [ -z "$(swapon --show)" ]; then
  fallocate -l 4G /echange && chmod 600 /echange && mkswap /echange >/dev/null && swapon /echange
  echo '/echange none swap sw 0 0' >> /etc/fstab
fi

if [ "${SANS_PAREFEU:-}" != 1 ]; then
  for regle in OpenSSH 80/tcp 443; do ufw allow "$regle" >/dev/null; done
  ufw --force enable >/dev/null
fi

echo "Construction et démarrage (plusieurs minutes la première fois)…"
dc build migrations
dc up -d
echo "30 2 * * * root bash $RACINE/deploy/sauvegarder.sh >> /var/log/creancia-sauvegarde.log 2>&1" > /etc/cron.d/creancia
chmod 644 /etc/cron.d/creancia

echo "Attente du premier passage du planificateur…"
sleep "${ATTENTE:-75}"
dc exec -T web npm run -s verifier || true
cat <<FIN

Site : https://$DOMAINE
À faire maintenant : copiez BACKUP_PASSPHRASE (fichier $RACINE/.env) dans votre gestionnaire de mots de passe.
Sans elle, une sauvegarde est illisible sur un autre serveur.
FIN
