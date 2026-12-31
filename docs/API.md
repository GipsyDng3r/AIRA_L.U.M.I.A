# API

Toutes les routes, sauf `/health` et `/ready`, commencent par `/api/v1`. La liste ci-dessous est produite à partir du code et un test vérifie qu'elle est à jour.

## Authentification

`POST /auth/login` renvoie `access_token` (15 minutes) et `refresh_token` (30 jours, à usage unique). Les autres appels portent l'en-tête `Authorization: Bearer <access_token>`. `POST /auth/refresh` échange le jeton de renouvellement contre une nouvelle paire. Présenter deux fois le même jeton ferme la session. `POST /auth/link` renvoie à une application connectée un code valable une minute, que `POST /auth/link/open` échange une seule fois contre une session : le compagnon ouvre ainsi le site sans jeton dans l'adresse.

```bash
curl -s https://api.exemple.fr/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email": "moi@exemple.fr", "password": "…", "device": "curl"}'
```

## Erreurs

```json
{"error": {"code": "budget_atteint", "message": "Texte affichable", "details": {}}}
```

| Code | Sens |
|---|---|
| `confirmation_budget` | Limite atteinte : renvoyer avec `confirm_over_budget: true` pour continuer |
| `budget_atteint` | Limite atteinte, politique « bloquer » |
| `aucun_modele_local` | Mode 100 % local demandé sans modèle local |
| `echec_modele` | Tous les essais ont échoué. `details.alternative` peut proposer un autre modèle |
| `renouvellement_concurrent` | Le jeton vient d'être renouvelé ailleurs : relire le jeton enregistré |

## Réponses en flux

`POST /conversations/{id}/messages` et `POST /incognito/messages` répondent en `text/event-stream`. Fermer la connexion arrête la génération, y compris chez le fournisseur.

| Événement | Données |
|---|---|
| `message` | La question est enregistrée |
| `routing` | Modèle choisi, raisons, coût estimé |
| `memory`, `sources` | Souvenirs et sources utilisés |
| `delta` | `{"text": "…"}` |
| `escalation` | Le modèle a été remplacé. Le texte déjà reçu est à effacer |
| `mission` | Une mission a été créée |
| `done` | Métadonnées, coût, état du budget |
| `error` | Même forme que les erreurs ci-dessus |

Avec `device: {"folders": ["Documents"]}`, une application installée sur un PC se dit prête à ouvrir ses fichiers. L'événement `device` (`id`, `tool`, `args`) lui demande alors une action ; elle répond par `POST /device/{id}` avec `text`, `name` et `data_b64`, ou `error`, dans les 10 minutes. `GET /health` annonce cette possibilité par `device` dans `features`.

`GET /missions/{id}/events` envoie `event`, `mission` puis `end`. Après une coupure, reprendre avec `?after=<dernier id>`.

## Fichiers

Le corps de `POST /documents` et de `POST /incognito/extract` est le fichier lui-même. Son nom est dans l'en-tête `X-File-Name`, encodé comme dans une URL.

## Routes

<!-- routes:début -->

### Comptes

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/auth/status` | Indique à l'écran de connexion si une inscription est possible. |
| `POST` | `/api/v1/auth/register` |  |
| `POST` | `/api/v1/auth/login` |  |
| `POST` | `/api/v1/auth/link` |  |
| `POST` | `/api/v1/auth/link/open` |  |
| `POST` | `/api/v1/auth/refresh` |  |
| `POST` | `/api/v1/auth/logout` |  |
| `GET` | `/api/v1/auth/sessions` |  |
| `DELETE` | `/api/v1/auth/sessions/{session_id}` |  |
| `GET` | `/api/v1/me` |  |
| `PATCH` | `/api/v1/me` |  |
| `POST` | `/api/v1/me/password` |  |
| `GET` | `/api/v1/me/export` |  |
| `POST` | `/api/v1/me/delete` |  |
| `GET` | `/api/v1/audit` |  |
| `GET` | `/api/v1/users` |  |
| `PATCH` | `/api/v1/users/{user_id}` |  |

### Confidentialité

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/privacy/status` |  |

### Conversations

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/conversations` |  |
| `POST` | `/api/v1/conversations` |  |
| `POST` | `/api/v1/conversations/import` |  |
| `GET` | `/api/v1/conversations/{conversation_id}` |  |
| `PATCH` | `/api/v1/conversations/{conversation_id}` |  |
| `DELETE` | `/api/v1/conversations/{conversation_id}` |  |
| `GET` | `/api/v1/conversations/{conversation_id}/export` |  |
| `POST` | `/api/v1/conversations/{conversation_id}/messages` |  |
| `POST` | `/api/v1/device/{request_id}` | Le compagnon Windows répond à un événement `device` de la conversation en cours. |

### Coûts

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/usage` |  |
| `GET` | `/api/v1/budget` |  |
| `PUT` | `/api/v1/budget` |  |
| `GET` | `/api/v1/alerts` |  |
| `POST` | `/api/v1/alerts/{alert_id}/ack` |  |

### Documents

| Méthode | Chemin | Remarque |
|---|---|---|
| `POST` | `/api/v1/documents` | Le corps de la requête est le fichier ; son nom est dans X-File-Name (encodé façon URL). |
| `GET` | `/api/v1/documents` |  |
| `GET` | `/api/v1/documents/search` |  |
| `GET` | `/api/v1/documents/{document_id}` |  |
| `DELETE` | `/api/v1/documents/{document_id}` |  |
| `GET` | `/api/v1/documents/{document_id}/image` |  |
| `GET` | `/api/v1/documents/{document_id}/file` | Télécharge un fichier créé par Aira. Toujours en pièce jointe : son contenu n'est jamais affiché ici. |

### Google

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/google/callback` | Retour de Google. Sans session : seul l'état à usage unique désigne l'utilisateur. |
| `GET` | `/api/v1/google` | État de la connexion. Le code secret et l'accès ne sont jamais renvoyés. |
| `DELETE` | `/api/v1/google` | Retire l'accès chez Google et oublie le projet. |
| `PUT` | `/api/v1/google/project` | Le code secret est chiffré et n'est jamais renvoyé par l'API. |
| `POST` | `/api/v1/google/link` | Adresse de la page d'accord de Google, valable dix minutes. |

### Incognito

| Méthode | Chemin | Remarque |
|---|---|---|
| `POST` | `/api/v1/incognito/messages` |  |
| `POST` | `/api/v1/incognito/extract` | Lit un fichier en mémoire vive et le renvoie à l'appareil, sans rien écrire sur le disque. |

### Missions

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/agents` |  |
| `GET` | `/api/v1/missions` |  |
| `POST` | `/api/v1/missions` |  |
| `GET` | `/api/v1/missions/{mission_id}` |  |
| `PATCH` | `/api/v1/missions/{mission_id}` |  |
| `DELETE` | `/api/v1/missions/{mission_id}` |  |
| `GET` | `/api/v1/missions/{mission_id}/files/{path}` |  |
| `POST` | `/api/v1/missions/{mission_id}/pause` |  |
| `POST` | `/api/v1/missions/{mission_id}/resume` |  |
| `POST` | `/api/v1/missions/{mission_id}/cancel` |  |
| `GET` | `/api/v1/approvals` |  |
| `POST` | `/api/v1/approvals/{approval_id}` |  |
| `GET` | `/api/v1/missions/{mission_id}/events` | Journal en direct. Après une coupure, le client reprend au dernier identifiant reçu. |

### Modèles

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/models` |  |
| `GET` | `/api/v1/image-models` | Modèles d'images proposés, avec leur prix estimé du moment. |
| `POST` | `/api/v1/models/refresh` |  |
| `PATCH` | `/api/v1/models/{model_id}` |  |
| `POST` | `/api/v1/router/preview` | Explique le choix du routeur sans appeler de modèle. |
| `GET` | `/api/v1/providers` |  |
| `PUT` | `/api/v1/providers/{name}/credential` | La clé est chiffrée et n'est jamais renvoyée par l'API. |
| `DELETE` | `/api/v1/providers/{name}/credential` |  |

### Mémoire

| Méthode | Chemin | Remarque |
|---|---|---|
| `POST` | `/api/v1/conversations/{conversation_id}/extract-memories` | Action explicite de l'utilisateur. Les souvenirs trouvés restent des propositions à valider. |
| `GET` | `/api/v1/memories` |  |
| `POST` | `/api/v1/memories` |  |
| `GET` | `/api/v1/memories/export` |  |
| `POST` | `/api/v1/memories/import` |  |
| `GET` | `/api/v1/memories/software` |  |
| `PUT` | `/api/v1/memories/software` |  |
| `PATCH` | `/api/v1/memories/{memory_id}` |  |
| `DELETE` | `/api/v1/memories/{memory_id}` |  |

### Outils

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/weather` | Temps présent dans une ville, à défaut celle de l'utilisateur. `code` suit la table météo de l'OMM. |
| `GET` | `/api/v1/tools` |  |
| `PUT` | `/api/v1/tools/{name}/permission` |  |
| `GET` | `/api/v1/mcp-servers` |  |
| `POST` | `/api/v1/mcp-servers` | Le serveur doit répondre : on n'enregistre pas une intégration qui ne fonctionne pas. |
| `POST` | `/api/v1/mcp-servers/{server_id}/refresh` |  |
| `PATCH` | `/api/v1/mcp-servers/{server_id}` |  |
| `DELETE` | `/api/v1/mcp-servers/{server_id}` |  |

### Pc

| Méthode | Chemin | Remarque |
|---|---|---|
| `POST` | `/api/v1/pc/link` |  |
| `POST` | `/api/v1/pc/warm` | La personne ouvre Aira : le modèle du PC se prépare pendant qu'elle écrit. |
| `POST` | `/api/v1/pc/link/{job}` |  |

### Projets

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/api/v1/projects` |  |
| `POST` | `/api/v1/projects` |  |
| `PUT` | `/api/v1/projects/{project_id}` |  |
| `DELETE` | `/api/v1/projects/{project_id}` |  |

### Système

| Méthode | Chemin | Remarque |
|---|---|---|
| `GET` | `/health` |  |
| `GET` | `/ready` |  |

### Voix

| Méthode | Chemin | Remarque |
|---|---|---|
| `POST` | `/api/v1/voice` |  |

<!-- routes:fin -->
