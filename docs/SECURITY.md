# Sécurité

## Où sont les secrets

| Secret | Emplacement |
|---|---|
| Clés d'API | base du serveur, chiffrées (Fernet), ou `.env` |
| Mots de passe | empreinte Argon2id |
| Jeton d'accès (15 min) | mémoire vive de l'interface |
| Jeton de renouvellement (30 jours, usage unique) | stockage du navigateur ou de l'application |
| Clé de signature Android | secrets GitHub, jamais dans le dépôt |

Le site et l'APK ne contiennent aucun secret. Le jeton de renouvellement est dans `localStorage`, lisible par un script qui s'exécuterait dans la page : une politique CSP interdit tout script étranger, le contenu des modèles n'est jamais interprété comme du HTML, et la réutilisation d'un jeton volé ferme la session.

## Ce qui protège quoi

- **Accès** : toutes les routes privées exigent un jeton, et chaque donnée est filtrée par propriétaire. Limites de débit par compte et par adresse. Inscriptions fermées après le premier compte.
- **Outils des agents** : chaque agent a une liste d'outils. Une action à risque élevé exige une validation, liée aux paramètres exacts et utilisable une seule fois. Le modèle ne peut pas contourner ce contrôle, qui est dans le code du serveur.
- **Fichiers du PC** : le serveur ne peut que demander. Le compagnon Windows vérifie sur le PC les dossiers autorisés, bloque les fichiers sensibles et affiche l'accord avant toute modification. Le texte lu part au modèle choisi, sauf en mode 100 % local. Rien n'en est gardé sur le serveur hors de la réponse. Voir [Compagnon Windows](WINDOWS.md).
- **Contenu trompeur** : les pages, documents et réponses d'outils sont présentés au modèle comme des données. Cela réduit le risque d'injection sans le supprimer, d'où les validations.
- **Terminal** : conteneur séparé, sans réseau, sans accès à la base ni aux secrets, utilisateur non privilégié, tout est effacé entre deux exécutions.
- **Internet en conversation** : le contenu trouvé est balisé comme non fiable. Aira ne peut lire que les adresses écrites par l'utilisateur ou issues d'une recherche : une adresse forgée, qui pourrait emporter des données, est refusée. Cinq consultations au plus par réponse.
- **Réseau** : les adresses privées sont refusées pour les pages Web et les serveurs MCP, sauf celles listées dans `MCP_ALLOWED_PRIVATE_HOSTS`.
- **Conteneurs** : système de fichiers en lecture seule, aucune capacité superflue. Base et Redis sans accès à Internet.

## Confidentialité

- **Incognito** : le serveur reçoit le contexte à chaque tour et n'écrit ni question, ni réponse, ni fichier. Seuls modèle, tokens et coût sont enregistrés. Rien n'est transmis à l'observabilité.
- **100 % local** : contrôlé dans le routeur, puis de nouveau juste avant l'appel. L'adresse d'Ollama doit être privée.
- **Journaux** : jamais de contenu de conversation. Les champs sensibles sont masqués.
- **Langfuse** (facultatif) : durées, modèles et coûts seulement.

L'administrateur du serveur peut techniquement lire la base. Les conversations n'y sont pas chiffrées individuellement : chiffre le disque du VPS si c'est un risque pour toi.

### Maison

- L'application Home Assistant reçoit du Supervisor un jeton qui donne accès à toute l'API. Il n'est transmis qu'au serveur, et le serveur n'accepte qu'une liste fermée d'actions (`backend/app/tools/home.py`).
- Le modèle ne fournit que des mots et une action. Le serveur choisit les appareils, décide si un accord est nécessaire et écrit la réponse. Ce texte est remplacé par une mention neutre dans l'historique, les résumés, les souvenirs et les missions.
- L'image d'une caméra est enregistrée dans la conversation, sur le serveur, et marquée « local ». Elle disparaît avec la conversation.

## Risques connus

- Un serveur MCP est contrôlé avant la connexion, mais son adresse IP n'est pas figée ensuite. N'ajoute que des serveurs de confiance.
- Pas de double authentification. Choisis un mot de passe long et unique.
- Aucun audit de sécurité externe n'a été fait.

## Signaler une faille

N'ouvre pas de ticket public. Utilise l'onglet *Security* du dépôt, *Report a vulnerability*. Le propriétaire du dépôt doit d'abord activer cette option dans *Settings*, *Security*.

## Si une clé a fui

Révoque-la d'abord chez le fournisseur, puis remplace-la dans « Modèles IA ». Si `SECRET_KEY` a fui, change-la et relance : toutes les sessions sont fermées. Si `ENCRYPTION_KEY` est vide, il faudra aussi ressaisir les clés d'API.
