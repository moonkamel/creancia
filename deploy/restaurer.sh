#!/usr/bin/env bash
# Remplace la base et les pièces par celles d'une sauvegarde : sudo bash deploy/restaurer.sh <fichier.tar.gpg>
# Sur un nouveau serveur : installer d'abord, puis donner l'ancienne phrase dans PHRASE=…
. "$(dirname "$0")/commun.sh"
FICHIER="${1:?Usage : restaurer.sh <fichier.tar.gpg>}"
TEMP="$(mktemp -d "$RACINE/.restauration.XXXXXX")"
trap 'rm -rf "$TEMP"' EXIT
PHRASE="${PHRASE:-$(reglage BACKUP_PASSPHRASE)}"
gpg --batch --quiet --pinentry-mode loopback --passphrase-file <(printf '%s' "$PHRASE") -d "$FICHIER" | tar -C "$TEMP" -xf -
[ -s "$TEMP/base.dump" ] && [ -f "$TEMP/pieces.tar" ] || { echo "Sauvegarde incomplète : rien n'a été modifié." >&2; exit 1; }
read -rp "Les données actuelles seront REMPLACÉES par celles de $(basename "$FICHIER"). Tapez « remplacer » : " reponse
[ "$reponse" = remplacer ] || { echo "Abandon : rien n'a été modifié."; exit 1; }
dc stop web worker
dc exec -T db dropdb -U creancia --force creancia
dc exec -T db createdb -U creancia creancia
dc exec -T db pg_restore -U creancia -d creancia --exit-on-error < "$TEMP/base.dump"
dc run --rm -T --no-deps web sh -c 'find /data -mindepth 1 -delete && tar -C /data -xf -' < "$TEMP/pieces.tar"
# AUTH_SECRET signe les liens déjà envoyés aux clients : reprendre l'ancien.
ANCIEN="$( . "$TEMP/reglages.env"; printf '%s' "$AUTH_SECRET")"
if [ "$ANCIEN" != "$(reglage AUTH_SECRET)" ]; then
  grep -v '^AUTH_SECRET=' "$RACINE/.env" > "$TEMP/env"
  echo "AUTH_SECRET='$ANCIEN'" >> "$TEMP/env"
  mv "$TEMP/env" "$RACINE/.env"
fi
dc up -d
echo "Restauration terminée."
