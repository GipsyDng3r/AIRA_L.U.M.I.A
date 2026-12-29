#!/usr/bin/env bash
# Démarre tous les services d'Aira Server. Si l'un s'arrête, tout s'arrête et Home Assistant peut relancer l'ensemble.
set -Eeuo pipefail

say() { printf '[Aira] %s\n' "$1"; }
as() { local user=$1; shift; setpriv --reuid "$user" --regid "$user" --init-groups --no-new-privs --inh-caps=-all "$@"; }
# À lancer avec « & » : exec fait de $! le processus lui-même, qui reçoit alors directement les signaux.
service() { local user=$1; shift; exec setpriv --reuid "$user" --regid "$user" --init-groups --no-new-privs --inh-caps=-all "$@"; }
option() { python3 -c 'import json, sys; print(json.load(open("/data/options.json")).get(sys.argv[1]) or "")' "$1"; }

# --- Déménagement depuis l'ancienne application -----------------------------------------------------
# Rien ne tourne encore : la copie est exacte. Les données d'origine ne sont jamais modifiées ni effacées.
move=/share/aira-demenagement.tar
if [ "$(option prepare_move)" = True ]; then
  [ -f /data/secrets.env ] || { say "Rien à déménager : cette application ne contient pas de données."; exit 1; }
  need=$(du -sm /data | cut -f1); free=$(df -Pm /share | awk 'NR==2 {print $4}')
  [ "$free" -gt $((need + 200)) ] || { say "Il faut $((need + 200)) Mo libres pour la copie, il en reste $free."; exit 1; }
  say "Copie des données."
  rm -f "$move" "$move.sha256" "$move.partiel"
  (umask 077; tar --numeric-owner --exclude=./options.json --exclude=./postgres/postmaster.pid -C /data -cf "$move.partiel" .)
  tar --numeric-owner --exclude=./options.json -C /data -df "$move.partiel" >/dev/null || { rm -f "$move.partiel"; say "La copie ne correspond pas à l'original. Rien n'a changé."; exit 1; }
  (umask 077; sha256sum <"$move.partiel" >"$move.sha256")
  mv "$move.partiel" "$move"
  say "Copie prête. Démarre maintenant la nouvelle application AIRA Server. Celle-ci s'arrête et garde ses données."
  exit 0
fi
moved=
if [ -f "$move" ] && [ ! -f /data/secrets.env ]; then
  say "Reprise des données de l'ancienne application."
  sha256sum <"$move" | cmp -s - "$move.sha256" || { say "La copie est abîmée. Recommence la préparation dans l'ancienne application."; exit 1; }
  # Dans un dossier à part : une reprise interrompue recommence de zéro.
  rm -rf /data/reprise; mkdir -m 700 /data/reprise
  tar --numeric-owner -xpf "$move" -C /data/reprise
  for part in postgres files tailscale; do rm -rf "/data/${part:?}"; mv "/data/reprise/$part" "/data/$part"; done
  mv /data/reprise/secrets.env /data/secrets.env  # en dernier : sa présence marque la fin de la reprise
  rm -rf /data/reprise
  moved=1
fi

# --- Dossiers et secrets --------------------------------------------------------------------------
chmod 755 /data
[ ! -f /data/options.json ] || chmod 600 /data/options.json
install -d -m 700 -o postgres -g postgres /data/postgres
install -d -m 700 -o aira -g aira /data/files
install -d -m 700 -o tailscale -g tailscale /data/tailscale /run/tailscale
install -d -m 755 -o postgres -g postgres /run/postgresql

# Gardé hors de l'environnement, dont héritent tous les services.
home_token=${SUPERVISOR_TOKEN:-}
unset SUPERVISOR_TOKEN HASSIO_TOKEN

hostname=$(option hostname); hostname=${hostname:-aira}
auth_key=$(option tailscale_auth_key)
extra_origins=$(option extra_origins)

if [ ! -f /data/secrets.env ]; then
  [ ! -f /data/postgres/PG_VERSION ] || { say "secrets.env a disparu alors que la base existe. Restaure une sauvegarde."; exit 1; }
  (
    umask 077
    for key in SECRET_KEY ENCRYPTION_KEY DATABASE_PASSWORD; do
      echo "$key=$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
    done >/data/secrets.env.partial
  )
  mv /data/secrets.env.partial /data/secrets.env
fi
# shellcheck disable=SC1091
. /data/secrets.env

# --- Arrêt propre ---------------------------------------------------------------------------------
declare -A pids=()
stop() {
  trap - EXIT TERM INT
  local code=${1:-0} name
  say "Arrêt en cours."
  for name in serveur worker tailscale redis; do
    [ -z "${pids[$name]:-}" ] || kill -TERM "${pids[$name]}" 2>/dev/null || true
  done
  for name in serveur worker; do
    [ -z "${pids[$name]:-}" ] || wait "${pids[$name]}" 2>/dev/null || true
  done
  # SIGINT : arrêt rapide et propre de PostgreSQL.
  if [ -n "${pids[base]:-}" ]; then
    kill -INT "${pids[base]}" 2>/dev/null || true
    wait "${pids[base]}" 2>/dev/null || true
  fi
  exit "$code"
}
trap 'stop 0' TERM INT
trap 'stop $?' EXIT

# --- Base et file d'attente : joignables seulement depuis ce conteneur ----------------------------
if [ ! -f /data/postgres/PG_VERSION ]; then
  say "Création de la base."
  # Un premier démarrage interrompu ne laisse pas une base à moitié créée.
  find /data/postgres -mindepth 1 -delete
  as postgres initdb -D /data/postgres --auth-local=peer --auth-host=scram-sha-256 --encoding=UTF8 --locale=C.UTF-8 >/dev/null
fi
# synchronous_commit=off : sur un disque lent, chaque écriture retarderait la réponse. Une coupure de courant peut faire
# perdre la dernière seconde, sans abîmer la base.
service postgres postgres -D /data/postgres -c listen_addresses=127.0.0.1 -c unix_socket_directories=/run/postgresql \
  -c synchronous_commit=off -c jit=off -c shared_buffers=64MB -c max_connections=50 -c log_min_messages=warning &
pids[base]=$!
for _ in $(seq 60); do as postgres pg_isready -q -h /run/postgresql && break; sleep 1; done
as postgres psql -qX -v ON_ERROR_STOP=1 -v password="$DATABASE_PASSWORD" -h /run/postgresql postgres <<'SQL'
-- Bases créées sous le premier nom du projet : seul le nom change.
SELECT 'ALTER DATABASE oria RENAME TO aira' WHERE EXISTS (SELECT FROM pg_database WHERE datname = 'oria') \gexec
SELECT 'ALTER ROLE oria RENAME TO aira' WHERE EXISTS (SELECT FROM pg_roles WHERE rolname = 'oria') \gexec
SELECT 'CREATE ROLE aira LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'aira') \gexec
ALTER ROLE aira PASSWORD :'password';
SELECT 'CREATE DATABASE aira OWNER aira' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'aira') \gexec
\connect aira
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS vector;
SQL
service redis redis-server --bind 127.0.0.1 --port 6379 --save '' --appendonly no --maxmemory 64mb --dir /tmp --loglevel warning &
pids[redis]=$!

# --- Serveur --------------------------------------------------------------------------------------
export ENVIRONMENT=production DATA_DIR=/data/files SECRET_KEY ENCRYPTION_KEY
export DATABASE_URL="postgresql://aira:$DATABASE_PASSWORD@127.0.0.1:5432/aira" REDIS_URL=redis://127.0.0.1:6379/0
export CORS_ORIGINS="https://gipsydng3r.github.io,https://localhost${extra_origins:+,$extra_origins}"
export HOME=/tmp
unset DATABASE_PASSWORD
as aira python -m app.migrate
# Seul Tailscale, dans ce conteneur, peut joindre ce port : ses en-têtes X-Forwarded-* sont donc fiables.
# Le jeton de la maison ne va qu'au serveur, pas au worker ni à Tailscale.
HOME_ASSISTANT_URL="${home_token:+http://supervisor/core}" HOME_ASSISTANT_TOKEN="$home_token" \
  service aira uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log --no-server-header \
  --proxy-headers --forwarded-allow-ips 127.0.0.1 --timeout-graceful-shutdown 20 &
pids[serveur]=$!
service aira python -m app.worker &
pids[worker]=$!
ready() { python3 -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/ready', timeout=4)" 2>/dev/null; }
for _ in $(seq 60); do ready && break; sleep 1; done
ready || { say "Le serveur ne répond pas."; exit 1; }
say "Le serveur fonctionne."
if [ -n "$moved" ]; then
  rm -f "$move" "$move.sha256"  # elle contient les clés : l'ancienne application garde l'original
  say "Données reprises. Vérifie tes conversations et tes souvenirs avant de désinstaller l'ancienne application."
fi

# --- Adresse HTTPS privée -------------------------------------------------------------------------
unset SECRET_KEY ENCRYPTION_KEY DATABASE_URL REDIS_URL
ts() { as tailscale tailscale --socket=/run/tailscale/tailscaled.sock "$@"; }
# Réseau en espace utilisateur : aucun privilège à demander à Home Assistant.
service tailscale tailscaled --tun=userspace-networking --statedir=/data/tailscale --socket=/run/tailscale/tailscaled.sock \
  >/tmp/tailscaled.log 2>&1 &
pids[tailscale]=$!
connect() {
  local name error
  for _ in $(seq 30); do [ -S /run/tailscale/tailscaled.sock ] && break; sleep 1; done
  say "Connexion à Tailscale. Si un lien s'affiche ci-dessous, ouvre-le pour autoriser Aira Server."
  if [ -n "$auth_key" ]; then
    (umask 077; printf '%s' "$auth_key" >/run/tailscale/key; chown tailscale /run/tailscale/key)
    ts up --hostname="$hostname" --accept-dns=false --auth-key=file:/run/tailscale/key || { rm -f /run/tailscale/key; return 1; }
    rm -f /run/tailscale/key
  else
    ts up --hostname="$hostname" --accept-dns=false || return 1
  fi
  say "Si Tailscale demande d'activer HTTPS, ouvre le lien affiché."
  ts serve --bg http://127.0.0.1:8000 || return 1
  # Demande le certificat dès maintenant : sans lui, l'adresse existe mais les navigateurs la refusent.
  name=$(ts status --json --peers=false | python3 -c 'import json, sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
  until error=$(ts cert --cert-file=- --key-file=- "$name" 2>&1 >/dev/null); do
    say "Pas encore de certificat HTTPS pour $name : ${error##*$'\n'}"
    say "Vérifie que « MagicDNS » et « HTTPS Certificates » sont activés sur https://login.tailscale.com/admin/dns. Nouvel essai dans 5 minutes."
    sleep 300
  done
  say "Tout est prêt. Adresse à saisir dans Aira : https://$name"
}
(
  trap - EXIT TERM INT
  # Une panne de Tailscale ne doit pas arrêter le serveur : nouvel essai toutes les minutes.
  until connect; do say "Tailscale n'est pas encore connecté. Nouvel essai dans une minute."; sleep 60; done
) &

code=0
wait -n "${pids[@]}" || code=$?
say "Un service s'est arrêté (code $code)."
exit 1
