# Partagé par les scripts de ce dossier.
set -euo pipefail
umask 077
RACINE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SAUVEGARDES="$RACINE/sauvegardes"
[ "$(id -u)" = 0 ] || { echo "À lancer avec sudo." >&2; exit 1; }
dc() { docker compose --env-file "$RACINE/.env" -f "$RACINE/deploy/compose.yml" "$@"; }
reglage() { ( set -a; . "$RACINE/.env"; printf '%s' "${!1:-}" ); }
