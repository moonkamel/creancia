#!/usr/bin/env bash
# Commandes courantes : sudo bash deploy/commande.sh verifier | journal | arreter-relances | reprendre-relances | commissaires <fichier.json>
. "$(dirname "$0")/commun.sh"
case "${1:-}" in
  verifier) dc exec -T web npm run -s verifier ;;
  journal) dc logs --tail 200 web worker ;;
  arreter-relances) dc stop worker && echo "Plus aucune relance ne part. Le site reste ouvert." ;;
  reprendre-relances) dc up -d worker ;;
  commissaires) dc exec -T web npm run -s commissaires -- /dev/stdin < "${2:?Indiquez le fichier des commissaires}" ;;
  *) sed -n 2p "$0" | cut -c3-; exit 1 ;;
esac
