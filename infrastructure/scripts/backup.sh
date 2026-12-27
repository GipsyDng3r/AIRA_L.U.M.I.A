#!/usr/bin/env bash
# Sauvegarde la base et les fichiers. Usage : infrastructure/scripts/backup.sh [dossier] ; garde 14 jeux.
set -euo pipefail
cd "$(dirname "$0")/../.."
dir="${1:-backups}"
stamp="$(date -u +%Y%m%d-%H%M%S)"
umask 077
mkdir -p "$dir"
trap 'rm -f "$dir/db-$stamp.dump.partiel" "$dir/data-$stamp.tar.gz.partiel"' EXIT
docker compose exec -T db pg_dump -U nexus -d nexus -Fc >"$dir/db-$stamp.dump.partiel"
docker compose exec -T backend tar -C /data -czf - . >"$dir/data-$stamp.tar.gz.partiel"
# Un fichier n'est rendu visible que s'il est complet et relisible.
docker compose exec -T db pg_restore --list <"$dir/db-$stamp.dump.partiel" >/dev/null
mv "$dir/db-$stamp.dump.partiel" "$dir/db-$stamp.dump"
mv "$dir/data-$stamp.tar.gz.partiel" "$dir/data-$stamp.tar.gz"
for kind in db data; do
  find "$dir" -maxdepth 1 -name "$kind-*" -not -name '*.partiel' | sort -r | tail -n +15 | xargs -r rm --
done
echo "Sauvegarde : $dir/db-$stamp.dump et $dir/data-$stamp.tar.gz"
