# Contexte de construction : dossier backend/
FROM python:3.13-slim-bookworm AS build
RUN pip install --no-cache-dir uv==0.11.32
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /srv
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

FROM python:3.13-slim-bookworm
RUN useradd --uid 10000 --create-home nexus && mkdir /data && chown nexus /data
WORKDIR /srv
COPY --from=build /srv/.venv /srv/.venv
COPY . .
ENV PATH=/srv/.venv/bin:$PATH PYTHONUNBUFFERED=1 DATA_DIR=/data ENVIRONMENT=production
USER nexus
EXPOSE 8000
# Les en-têtes X-Forwarded-* ne sont acceptés que parce que seul le proxy Caddy peut joindre ce port.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--no-server-header", \
     "--proxy-headers", "--forwarded-allow-ips", "*", "--timeout-graceful-shutdown", "20"]
