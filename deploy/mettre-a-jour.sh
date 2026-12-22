#!/usr/bin/env bash
# Sauvegarde, récupère la dernière version, puis redémarre : sudo bash deploy/mettre-a-jour.sh
. "$(dirname "$0")/commun.sh"
# Dans une fonction : ce fichier peut changer pendant sa propre exécution.
mise_a_jour() {
  bash "$RACINE/deploy/sauvegarder.sh"
  # Git refuse un dossier appartenant à un autre compte : on agit au nom de son propriétaire.
  # Le code doit rester lisible par le compte sans privilèges qui fait tourner le site.
  (umask 022; sudo -H -u "$(stat -c %U "$RACINE")" git -C "$RACINE" pull --ff-only)
  dc build migrations
  dc up -d
  dc restart caddy # relit sa configuration si elle a changé
  docker image prune -f >/dev/null
  sleep "${ATTENTE:-75}"
  dc exec -T web npm run -s verifier
}
mise_a_jour
exit
