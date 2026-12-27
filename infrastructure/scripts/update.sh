#!/usr/bin/env bash
# Met à jour la production : sauvegarde, récupération du code, reconstruction, migration, contrôle.
set -euo pipefail
cd "$(dirname "$0")/../.."
infrastructure/scripts/backup.sh
git pull --ff-only
docker compose build --pull
docker compose up -d --remove-orphans
port="$(grep -E '^BACKEND_PORT=' .env | cut -d= -f2 || true)"
for _ in $(seq 30); do
  if curl -fsS "http://127.0.0.1:${port:-8000}/ready" >/dev/null 2>&1; then
    echo "Mise à jour réussie."
    exit 0
  fi
  sleep 2
done
echo "Le backend ne répond pas. Consulter : docker compose logs backend migrate" >&2
exit 1
