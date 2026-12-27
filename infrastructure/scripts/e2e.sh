#!/usr/bin/env bash
# Parcours complets dans Chrome contre le vrai serveur, avec un OpenRouter simulé.
# Demande PostgreSQL (avec pgvector) et Redis. La base E2E_DATABASE_URL est effacée à chaque lancement.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
data=$(mktemp -d)
pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true; rm -rf "$data"' EXIT

admin=${E2E_ADMIN_URL:-postgresql://nexus:nexus@localhost:5432/postgres}
export DATABASE_URL=${E2E_DATABASE_URL:-postgresql://nexus:nexus@localhost:5432/nexus_e2e}
export REDIS_URL=${E2E_REDIS_URL:-redis://localhost:6379/9}
export SECRET_KEY="e2e-$(head -c 32 /dev/urandom | base64 | tr -d '/+=\n')"
export ENVIRONMENT=test DATA_DIR="$data" CORS_ORIGINS=http://localhost:4173
export OPENROUTER_BASE_URL=http://127.0.0.1:8099/api/v1 OPENROUTER_API_KEY=
export RATE_LIMIT_PER_MINUTE=5000 AUTH_RATE_LIMIT_PER_MINUTE=1000

cd "$root/backend"
uv run python - "$admin" "$DATABASE_URL" <<'PY'
import sys
import psycopg
name = sys.argv[2].rsplit("/", 1)[1]
with psycopg.connect(sys.argv[1], autocommit=True) as c:
    c.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
    c.execute(f'CREATE DATABASE "{name}"')
PY
uv run python -m app.migrate
uv run --no-sync python -m tests.fake_openrouter 8099 & pids+=($!)
uv run uvicorn app.main:app --port 8010 --log-level warning > "$data/api.log" 2>&1 & pids+=($!)
uv run python -m app.worker > "$data/worker.log" 2>&1 & pids+=($!)

cd "$root/apps/web"
npx vite build --logLevel warn
./node_modules/.bin/vite preview --port 4173 --strictPort > /dev/null & pids+=($!)
for url in http://127.0.0.1:8010/ready http://localhost:4173; do
  curl -fsS --noproxy '*' --retry 30 --retry-delay 1 --retry-all-errors -o /dev/null "$url"
done
npx playwright test "$@" || { tail -n 40 "$data"/*.log; exit 1; }
