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

React 19, Tailwind 4, Radix, Zustand pour l'état local et TanStack Query pour les données du serveur. Aira, le personnage, est dans `src/components/Oria.tsx` : symbole, logotype, visages selon l'humeur (`calme`, `pense`, `joie`, `desolee`). Ses images sont dans `src/assets/oria` ; elles sont décoratives, le texte voisin porte toujours l'information. Le visage est toujours celui de l'illustration d'origine : les expressions, le clignement et la parole sont de petits calques posés dessus, fabriqués par `infrastructure/illustrations/expressions.py`. Le thème tient dans `src/index.css` : surfaces (`panel`, `glass`), dégradé principal (`fill`), bulle (`bubble`), animations d'Aira, et des variables de couleur par thème. Les animations s'arrêtent si le système demande de réduire les mouvements.

## Fichiers créés par Aira

L'outil `file_create` (`app/tools/builtin.py`) reçoit du Markdown, du CSV ou du texte ; `app/documents/render.py` en fait un PDF, un document Word, un classeur, une présentation ou une archive. Aucun code du modèle n'est exécuté, et les programmes exécutables sont refusés. En conversation, `app/services/chat.py` rappelle le modèle après chaque fichier, cinq appels au plus. Le fichier est conservé dans `DATA_DIR/files/<compte>`, son texte source est indexé pour pouvoir être modifié, et tout est effacé avec la conversation. En incognito, il part directement vers l'appareil sans être écrit. L'outil n'est proposé que si l'échange laisse penser à un fichier, car sa description coûte environ 600 tokens par appel.

## Aperçu des pages créées par Aira

Ce code est écrit par un modèle : il est traité comme hostile. `src/features/chat/Preview.tsx` l'affiche dans un cadre `sandbox` sans `allow-same-origin`, donc sans origine : ni session, ni stockage, ni accès à la page d'Aira. Le cadre charge `public/apercu.html`, qui refuse de fonctionner ailleurs que dans un tel cadre. Sa politique de sécurité interdit le réseau, sauf les scripts, styles et polices de cinq hébergeurs de bibliothèques et de Google Fonts. La politique de l'application interdit au cadre de naviguer vers un autre site. Le seul échange est un message texte : le contenu dans un sens, les erreurs dans l'autre. Le parcours Chrome vérifie que la session, la page, le serveur et les images distantes restent hors d'atteinte.
