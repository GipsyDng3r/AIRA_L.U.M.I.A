#!/usr/bin/env bash
# Installe ou relance ORIA Server sur une machine Linux avec Docker.
# Si Tailscale est connecté, publie aussi l'adresse HTTPS privée à saisir dans l'application.
# Relançable sans risque : un .env existant n'est jamais modifié.
set -euo pipefail
cd "$(dirname "$0")/../.."

fail() { printf '\nArrêt : %s\n' "$1" >&2; exit 1; }
step() { printf '\n== %s\n' "$1"; }

step "Vérification de la machine"
case "$(uname -m)" in
  x86_64 | aarch64 | arm64) ;;
  *) fail "processeur $(uname -m) non pris en charge. Il faut un système 64 bits." ;;
esac
for tool in openssl curl docker; do
  command -v "$tool" >/dev/null || fail "« $tool » n'est pas installé."
done
docker compose version >/dev/null 2>&1 || fail "le module Docker Compose manque."
docker info >/dev/null 2>&1 || fail "Docker ne répond pas. Relance cette commande avec sudo."
memory=$(awk '/^MemTotal/ {print int($2 / 1024)}' /proc/meminfo)
[ "$memory" -ge 1800 ] || echo "Attention : $memory Mo de mémoire. 2 Go sont le minimum conseillé."
free=$(df -Pm . | awk 'NR == 2 {print $4}')
[ "$free" -ge 6000 ] || echo "Attention : $free Mo libres sur le disque. Prévois au moins 6 Go."

step "Réglages"
if [ -f .env ]; then
  echo ".env existe déjà : il est conservé tel quel."
else
  # Une base déjà créée avec un autre mot de passe deviendrait inaccessible.
  if docker volume inspect oria_postgres >/dev/null 2>&1; then
    fail "une base ORIA existe déjà, mais .env a disparu. Remets ta copie de .env ici, puis relance."
  fi
  umask 077
  partial=$(mktemp .env.XXXXXX)
  trap 'rm -f "$partial"' EXIT
  while IFS= read -r line; do
    case "$line" in
      SECRET_KEY= | POSTGRES_PASSWORD= | SANDBOX_TOKEN= | ENCRYPTION_KEY=) line="$line$(openssl rand -hex 32)" ;;
    esac
    printf '%s\n' "$line"
  done <.env.example >"$partial"
  mv "$partial" .env
  echo "Secrets générés dans .env. Garde une copie de ce fichier hors de cette machine."
fi
# Avec sudo, le fichier doit rester lisible par la personne qui a cloné le dépôt.
[ "$(id -u)" -ne 0 ] || chown --reference=.env.example .env

step "Construction et démarrage (plusieurs minutes la première fois)"
docker compose up -d --build
port=$(sed -n 's/^BACKEND_PORT=//p' .env)
port=${port:-8000}
ready=
for _ in $(seq 60); do
  if curl -fsS --noproxy '*' "http://127.0.0.1:$port/ready" >/dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
[ -n "$ready" ] || fail "ORIA Server ne répond pas. Regarde : docker compose logs --tail 50 backend migrate"
echo "ORIA Server fonctionne sur cette machine."

step "Adresse pour l'application"
if ! command -v tailscale >/dev/null; then
  echo "Tailscale n'est pas installé : le serveur n'est joignable que depuis cette machine."
  echo "Installe-le et connecte-le, puis relance ce script. Voir docs/NAS.md."
  exit 0
fi
name=$(tailscale status --json --peers=false 2>/dev/null | sed -n 's/^ *"DNSName": *"\([^"]*\)\.",*$/\1/p' | head -n 1 || true)
[ -n "$name" ] || fail "Tailscale n'est pas connecté. Lance « sudo tailscale up », puis relance ce script."
# Ne remplace pas un autre service déjà publié sur cette machine.
current=$(tailscale serve status 2>/dev/null || true)
if printf '%s' "$current" | grep -q 'proxy http' && ! printf '%s' "$current" | grep -q "127.0.0.1:$port\$"; then
  fail "Tailscale publie déjà un autre service ici. Vérifie « tailscale serve status » avant de continuer."
fi
echo "Si Tailscale affiche un lien, ouvre-le pour activer HTTPS."
tailscale serve --bg "http://127.0.0.1:$port"
for _ in $(seq 20); do
  if curl -fsS --max-time 10 "https://$name/ready" >/dev/null 2>&1; then
    printf '\nTout est prêt. Adresse à saisir dans ORIA :\n\n    https://%s\n\n' "$name"
    echo "Crée ton compte maintenant : le premier compte devient administrateur."
    exit 0
  fi
  sleep 3
done
fail "https://$name ne répond pas encore. Vérifie que HTTPS est activé dans Tailscale, puis relance ce script."
