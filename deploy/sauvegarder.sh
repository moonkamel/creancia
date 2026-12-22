#!/usr/bin/env bash
# Sauvegarde chiffrée de la base, des pièces et des réglages. Lancée chaque nuit ; 14 jours conservés.
. "$(dirname "$0")/commun.sh"
mkdir -p "$SAUVEGARDES"
TEMP="$(mktemp -d "$SAUVEGARDES/.en-cours.XXXXXX")"
trap 'rm -rf "$TEMP"' EXIT
dc exec -T db pg_dump -U creancia -Fc creancia > "$TEMP/base.dump"
dc exec -T web tar -C /data -cf - . > "$TEMP/pieces.tar"
cp "$RACINE/.env" "$TEMP/reglages.env"
FICHIER="$SAUVEGARDES/creancia-$(date +%Y%m%d-%H%M%S).tar.gpg"
tar -C "$TEMP" -cf - base.dump pieces.tar reglages.env |
  gpg --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 \
    --passphrase-file <(reglage BACKUP_PASSPHRASE) -o "$TEMP/archive.gpg"
mv "$TEMP/archive.gpg" "$FICHIER"
DISTANT="$(reglage BACKUP_REMOTE)"
[ -z "$DISTANT" ] || rclone copy "$FICHIER" "$DISTANT"
find "$SAUVEGARDES" -maxdepth 1 -name 'creancia-*.tar.gpg' -mtime +14 -delete
echo "$(date '+%F %T') sauvegarde : $FICHIER"
