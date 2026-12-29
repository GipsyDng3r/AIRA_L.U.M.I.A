#!/usr/bin/env bash
# Identifiant du socle de l'image Home Assistant. Il change avec la recette, avec les dépendances Python et chaque mois,
# pour recevoir les correctifs de Debian, PostgreSQL, Redis et Tailscale. La version d'Aira seule ne le change pas.
set -euo pipefail
cd "$(dirname "$0")/../.."
{
  date -u +%Y-%m
  sed '/^FROM base$/,$d' homeassistant/aira-server/Dockerfile
  sed '0,/^version = /{/^version = /d}' backend/pyproject.toml
  sed '/^name = "aira-backend"$/{n;d}' backend/uv.lock
} | sha256sum | cut -c1-16
