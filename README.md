<p align="center"><img src="docs/images/aira.webp" alt="Aira, une fée blonde en robe noire, ailes blanches déployées, entourée de deux anneaux de lumière" width="360"></p>

# AIRA L.U.M.I.A

*Life Unit for Multisensory Interactive Awareness*

Aira est une assistante personnelle : plusieurs modèles, des agents qui travaillent seuls sous ton contrôle, une mémoire que tu peux lire et effacer. Site web, application Android et serveur t'appartiennent.

- **Un routeur** choisit le modèle selon la demande, ta stratégie et ton budget, puis explique son choix et son coût.
- **Trois modes de confidentialité** : mémoire, incognito, 100 % local.
- **Des missions** : plan, agents spécialisés, vérification, rapport. Les actions sensibles attendent toujours ton accord.
- **OpenRouter** comme passerelle. Anthropic, OpenAI, Gemini et Ollama en direct sont facultatifs.

L'état exact, avec ce qui a été vérifié et ce qui ne l'a pas été, est dans [PROJECT_STATUS.md](PROJECT_STATUS.md).

## Comment c'est fait

```
Site (GitHub Pages) ─┐
                     ├─ HTTPS ─ Serveur (FastAPI) ─ PostgreSQL + pgvector, Redis
Application Android ─┤              │
Compagnon Windows   ─┘              │
                                    ├─ Worker (missions) ─ Terminal isolé
                                    └─ OpenRouter, ou Ollama sur ta machine
```

Le site et l'application ne contiennent ni clé ni donnée : ils demandent l'adresse de ton serveur au premier lancement.

## Démarrer

| Je veux… | Guide |
|---|---|
| l'essayer sur mon ordinateur | [Installation](docs/INSTALLATION.md) |
| installer Aira Server dans Home Assistant | [Home Assistant](homeassistant/aira-server/DOCS.md) |
| installer Aira Server chez moi (NAS, VM) | [NAS ou machine Linux](docs/NAS.md) |
| l'installer sur un VPS | [Déploiement](docs/DEPLOYMENT.md) |
| l'application Android | [Android](docs/ANDROID.md) |
| Aira sur mon bureau Windows | [Compagnon Windows](docs/WINDOWS.md) |
| ajouter ma clé OpenRouter | [Fournisseurs](docs/PROVIDERS.md) |
| apprendre à m'en servir | [Guide d'utilisation](docs/USER_GUIDE.md) |
| comprendre le code | [Architecture](docs/ARCHITECTURE.md), [API](docs/API.md) |
| vérifier la sécurité | [Sécurité](docs/SECURITY.md) |

## Commandes

```bash
# Installer
(cd backend && uv sync)
(cd apps/web && npm ci)

# Lancer le frontend            http://localhost:5173
(cd apps/web && npm run dev)

# Lancer le backend             http://localhost:8000
docker compose up -d --build

# Tests
(cd backend && uv run pytest)
(cd apps/web && npm run lint && npm test)
(cd apps/web && npm run test:e2e)

# Compiler le frontend
(cd apps/web && npm run build)

# Compiler l'APK de test
(cd apps/web && npm run android:sync) && (cd apps/android && ./gradlew assembleDebug)

# Déployer le site              après l'activation de Pages, voir docs/DEPLOYMENT.md
git push origin main

# Publier une version Android
git tag v0.1.0 && git push origin v0.1.0

# Mettre à jour la production   sur le serveur
infrastructure/scripts/update.sh
```

## Licence

[MIT](LICENSE)
