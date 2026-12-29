# Aira Server en un seul conteneur, pour Home Assistant : PostgreSQL, Redis, serveur, worker et Tailscale.
# Sans le code local, l'image se construit avec le code du dépôt GitHub.
FROM python:3.13-slim-trixie AS download
ADD https://github.com/GipsyDng3r/AIRA_L.U.M.I.A/archive/refs/heads/main.tar.gz /source.tar.gz
RUN mkdir /out && tar -xzf /source.tar.gz -C /out --strip-components=2 --wildcards '*/backend/*'

# Les tests remplacent cette étape par le code local : --build-context source=backend
FROM scratch AS source
COPY --from=download /out /

FROM python:3.13-slim-trixie AS build
RUN pip install --no-cache-dir uv==0.11.32
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /srv
COPY --from=source /pyproject.toml /uv.lock ./
RUN uv sync --frozen --no-dev

FROM tailscale/tailscale:stable AS tailscale

FROM redis:7-bookworm AS redis

# Le socle : tout ce qui est lourd et change rarement. La publication le réutilise d'une version à l'autre, pour qu'une mise à
# jour ne télécharge que le code d'Aira (voir infrastructure/scripts/home-assistant-base-key.sh).
# Images Debian officielles : leurs programmes se copient sans rien installer, et la ligne RUN vérifie qu'ils fonctionnent.
FROM pgvector/pgvector:pg17-trixie AS base
COPY --from=build /usr/local /usr/local
# Absents de l'image de base. Sans eux, Tailscale ne peut pas obtenir le certificat HTTPS.
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=redis /usr/local/bin/redis-server /usr/local/bin/
COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscaled /usr/local/bin/
RUN ldconfig \
 && for user in oria:10000 tailscale:10001 redis:10002; do useradd --uid "${user#*:}" --no-create-home "${user%:*}"; done \
 && python3 -c "import ctypes, ssl, sqlite3, bz2, lzma, zlib, uuid; assert ssl.create_default_context().get_ca_certs()" && redis-server --version && postgres --version
WORKDIR /srv
COPY --from=build /srv/.venv /srv/.venv

FROM base
COPY --from=source /alembic.ini /srv/
COPY --from=source /app /srv/app
COPY --from=source /config /srv/config
COPY --from=source /migrations /srv/migrations
COPY run.sh /run.sh
RUN chmod 755 /run.sh
ENV PATH=/srv/.venv/bin:/usr/lib/postgresql/17/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
HEALTHCHECK --interval=120s --timeout=10s --start-period=120s --retries=5 \
  CMD ["python3", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/ready', timeout=4)"]
ARG BUILD_VERSION=dev BUILD_ARCH=amd64
LABEL io.hass.version="$BUILD_VERSION" io.hass.type="app" io.hass.arch="$BUILD_ARCH"
# L'image de base déclare un volume et un point d'entrée propres à PostgreSQL.
ENTRYPOINT []
CMD ["/run.sh"]
