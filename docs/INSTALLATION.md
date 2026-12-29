# Installation sur un ordinateur

Pour un serveur accessible depuis ton téléphone, suis plutôt [DEPLOYMENT.md](DEPLOYMENT.md).

## Le plus simple : Docker

Il faut Git, Docker avec Compose, et Node 24 pour l'interface.

```bash
git clone https://github.com/GipsyDng3r/AIRA_L.U.M.I.A.git aira
cd aira
cp .env.example .env
```

Dans `.env`, remplis `SECRET_KEY`, `POSTGRES_PASSWORD` et `SANDBOX_TOKEN` avec trois valeurs différentes, chacune produite par :

```bash
openssl rand -hex 32
```

Puis lance le serveur et l'interface :

```bash
docker compose up -d --build
curl http://localhost:8000/ready
cd apps/web && npm ci && npm run dev
```

Ouvre http://localhost:5173, indique l'adresse `http://localhost:8000`, crée ton compte, puis ajoute ta clé OpenRouter dans « Modèles IA ». Le premier compte créé est administrateur.

## Pour développer

Il faut en plus Python 3.12 ou plus récent, [uv](https://docs.astral.sh/uv/), PostgreSQL 16 avec l'extension pgvector, et Redis 7.

```bash
sudo -u postgres psql -c "CREATE ROLE oria LOGIN SUPERUSER PASSWORD 'oria'"
sudo -u postgres createdb -O oria oria
sudo -u postgres createdb -O oria oria_test

cd backend
uv sync
export SECRET_KEY=$(openssl rand -hex 32)
export DATABASE_URL=postgresql://oria:oria@localhost:5432/oria
export REDIS_URL=redis://localhost:6379/0
uv run python -m app.migrate
uv run uvicorn app.main:app --reload     # premier terminal
uv run python -m app.worker              # second terminal, mêmes variables
```

Garde la même valeur de `SECRET_KEY` d'un lancement à l'autre : elle protège les sessions et les clés enregistrées. Le rôle est superutilisateur uniquement parce que la migration crée l'extension `vector` et que les tests recréent leurs bases.

| Vérification | Commande |
|---|---|
| Style et types Python | `uv run ruff check . && uv run mypy app` |
| Tests du serveur | `uv run pytest` |
| Style et types de l'interface | `npm run lint && npm run typecheck` |
| Tests de l'interface | `npm test` |
| Parcours complets dans Chrome | `npm run test:e2e` |
| Dépendances vulnérables | `npm audit`, `uvx pip-audit` |

Les tests n'appellent aucun service réel : les fournisseurs d'IA sont simulés au niveau HTTP. Les données simulées n'existent que dans les dossiers de tests.

Après un changement du modèle de données : `uv run alembic revision --autogenerate -m "description"`, puis relis le fichier produit.
Après un changement de route : `uv run python scripts/api_doc.py`.
