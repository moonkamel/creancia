#!/usr/bin/env bash
# Démarre le PostgreSQL local s'il ne tourne pas, puis crée les bases creancia et creancia_test.
set -euo pipefail

if ! pg_isready -h localhost -q 2>/dev/null; then
  if command -v pg_ctlcluster >/dev/null 2>&1; then
    pg_ctlcluster 16 main start
  else
    echo "PostgreSQL ne tourne pas sur localhost:5432 : démarrez-le (ou utilisez Docker)." >&2
    exit 1
  fi
  for _ in $(seq 1 20); do pg_isready -h localhost -q && break; sleep 0.5; done
fi

run_psql() { su postgres -c "psql -v ON_ERROR_STOP=1 -qtAc \"$1\"" 2>/dev/null || psql -U postgres -h localhost -v ON_ERROR_STOP=1 -qtAc "$1"; }

run_psql "ALTER USER postgres PASSWORD 'postgres';" >/dev/null
for db in creancia creancia_test; do
  if [ "$(run_psql "SELECT 1 FROM pg_database WHERE datname='${db}'")" != "1" ]; then
    run_psql "CREATE DATABASE ${db};"
  fi
done
echo "Bases creancia et creancia_test prêtes."
