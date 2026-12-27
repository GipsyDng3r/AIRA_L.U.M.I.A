#!/usr/bin/env bash
# Essaie l'application Home Assistant sans Home Assistant : premier démarrage, arrêt propre, reprise, panne.
# Usage : test-home-assistant.sh <image>. La connexion à Tailscale n'est pas couverte.
set -euo pipefail
image=$1
name="oria-ha-test-$$"
trap 'docker rm -fv "$name" >/dev/null 2>&1 || true; docker volume rm "$name" >/dev/null 2>&1 || true' EXIT
fail() { echo "Échec : $1" >&2; docker logs --tail 60 "$name" >&2; exit 1; }
started() {
  for _ in $(seq 120); do
    [ "$(docker logs "$name" 2>&1 | grep -c 'Le serveur fonctionne')" -ge "$1" ] && return
    sleep 0.5
  done
  fail "le serveur n'a pas démarré"
}
call() {
  docker exec "$name" python3 -c '
import json, sys, urllib.error, urllib.request as u
body = json.dumps({"email": "essai@example.com", "password": "mot-de-passe-essai"}).encode()
try:
    print(u.urlopen(u.Request("http://127.0.0.1:8000/api/v1/auth/" + sys.argv[1], body, {"Content-Type": "application/json"})).status)
except urllib.error.HTTPError as e:
    print(e.code)' "$1"
}

docker volume create "$name" >/dev/null
docker run --rm -v "$name:/data" "$image" sh -c 'echo "{\"hostname\": \"oria\"}" >/data/options.json'
docker run -d --init --name "$name" --tmpfs /tmp -v "$name:/data" "$image" >/dev/null
started 1
[ "$(call register)" = 201 ] || fail "création du compte"
[ "$(docker exec "$name" stat -c '%a %U' /data/secrets.env)" = "600 root" ] || fail "droits des secrets"

docker stop -t 60 "$name" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$name")" = 0 ] || fail "arrêt"
docker start "$name" >/dev/null
started 2
[ "$(call login)" = 200 ] || fail "le compte n'a pas survécu au redémarrage"
[ "$(call register)" = 403 ] || fail "les inscriptions devraient être fermées"
! docker logs "$name" 2>&1 | grep -q "not properly shut down" || fail "la base n'a pas été arrêtée proprement"

docker exec "$name" python3 -c '
import os, signal
for p in filter(str.isdigit, os.listdir("/proc")):
    if int(p) != os.getpid() and b"app.worker\0" in open(f"/proc/{p}/cmdline", "rb").read():
        os.kill(int(p), signal.SIGKILL)'
for _ in $(seq 40); do
  [ "$(docker inspect -f '{{.State.Status}}' "$name")" = exited ] && break
  sleep 0.5
done
[ "$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$name")" = "exited 1" ] || fail "la panne d'un service devrait arrêter le conteneur"
echo "Application Home Assistant : démarrage, arrêt, reprise et panne vérifiés."
