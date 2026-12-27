#!/usr/bin/env bash
# Restaure un jeu de sauvegarde. REMPLACE les données actuelles.
# Usage : infrastructure/scripts/restore.sh backups/db-DATE.dump backups/data-DATE.tar.gz
set -euo pipefail
db="$(realpath "${1:?fichier .dump manquant}")"
data="$(realpath "${2:?fichier .tar.gz manquant}")"
cd "$(dirname "$0")/../.."
if [[ "${NEXUS_RESTORE_YES:-}" != 1 ]]; then
  read -r -p "Les données actuelles seront remplacées. Taper RESTAURER pour continuer : " answer
  [[ "$answer" == RESTAURER ]] || { echo "Abandon."; exit 1; }
fi
docker compose stop backend worker
# --single-transaction : en cas d'erreur, la base reste dans son état précédent.
docker compose exec -T db pg_restore -U nexus -d nexus --clean --if-exists --no-owner --single-transaction <"$db"
docker compose run --rm -T --no-deps --entrypoint sh backend -c 'find /data -mindepth 1 -delete && tar -C /data -xzf -' <"$data"
docker compose run --rm migrate
docker compose up -d backend worker
echo "Restauration terminée."
