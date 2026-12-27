# Architecture

## Dossiers

```
apps/web/            interface React (site et application)
apps/android/        projet Android généré par Capacitor
backend/app/
  api/               routes
  router/            classement de la demande, choix du modèle, escalade
  providers/         OpenRouter, OpenAI, Anthropic, Gemini, Ollama
  billing/           réservations, coûts, budgets
  privacy/           règles des trois modes, export, suppression
  memory/ documents/ souvenirs, extraction, recherche
  tools/             outils intégrés, MCP, contrôle des adresses
  agents/            graphe LangGraph, exécution des missions
  worker.py          tâches de fond
infrastructure/      Docker, Caddy, scripts
```

## Parcours d'un message

1. Le classement, fait de règles sans appel de modèle, reconnaît le type de tâche et sa complexité.
2. Le routeur écarte les modèles inadaptés (capacités, contexte, confidentialité, budget), puis note les autres selon la stratégie.
3. Une réservation bloque le coût maximal dans le budget, sous verrou PostgreSQL. Deux appels simultanés ne peuvent pas dépasser la limite.
4. La réponse arrive en flux. Une panne, une réponse vide ou tronquée fait passer à un modèle plus capable, dans la limite du budget.
5. Le coût réel remplace la réservation. Il est noté confirmé ou estimé.

## Missions

`planifier → valider le plan → préparer → raisonner ⇄ agir → vérifier → rapport`

L'état est enregistré dans PostgreSQL après chaque étape. Une mission reprend donc après une validation, une pause ou un redémarrage du worker. Un bail empêche deux workers de prendre la même mission. Les tâches s'exécutent l'une après l'autre.

## Choix techniques

| Choix | Raison |
|---|---|
| Classement par règles | Gratuit, immédiat, explicable, et rien n'est envoyé avant le choix du modèle |
| Jetons `Bearer` plutôt que cookies | Site et serveur sur des domaines différents, même mécanisme sur Android, pas de surface CSRF |
| Adresses en `#/…` | GitHub Pages et Android servent des fichiers statiques |
| Caddy plutôt que Nginx | Certificats automatiques en quelques lignes |
| Incognito sans état | Ce qui n'est jamais écrit n'a pas à être effacé |
| pgvector sans dimension fixe | Changer de modèle d'indexation sans migration |
| Textes français comme clés de traduction | Le code reste lisible. Une langue s'ajoute avec un seul fichier dans `src/i18n` |
| Terminal dans un conteneur séparé | Le worker, qui détient les secrets, n'exécute jamais de commande d'un modèle |

## Interface

React 19, Tailwind 4, Radix, Zustand pour l'état local et TanStack Query pour les données du serveur. ORIA, le personnage, est dans `src/components/Oria.tsx` : symbole, logotype, visages et bustes selon l'humeur (`calme`, `pense`, `joie`, `desolee`). Ses images sont dans `src/assets/oria` ; elles sont décoratives, le texte voisin porte toujours l'information. Le style manga tient dans `src/index.css` : cases encrées (`panel`), trame (`tone`), lignes de vitesse (`speed-lines`), bulle (`bubble`), fond de portrait (`halo`), et des variables de couleur par thème.
