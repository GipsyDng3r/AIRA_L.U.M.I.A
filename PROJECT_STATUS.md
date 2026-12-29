# État du projet

Mis à jour le 28 décembre 2026. Ce fichier est revu à la fin de chaque phase. « Vérifié » veut dire essayé réellement, de la façon indiquée.

| Phase | État | Vérification |
|---|---|---|
| 0. Audit et préparation | Terminée | Environnement et versions contrôlés |
| 1. Socle | Terminée | 405 tests backend sur de vrais PostgreSQL et Redis, images Docker construites, sauvegarde puis restauration essayées |
| 2. Interface | Terminée | Types, lint, 18 tests, 12 parcours complets dans Chrome (ordinateur et mobile, thèmes sombre et clair) |
| 3. Modèles et routeur | Terminée | Testée avec des fournisseurs simulés |
| 4. Mémoire et confidentialité | Terminée | Testée, y compris l'absence de trace en incognito |
| 5. Agents, outils et missions | Terminée | Testée avec des modèles simulés, terminal isolé éprouvé |
| 6. Documents et MCP | Terminée | Testée avec de vrais fichiers et un vrai serveur MCP de test |
| 7. Application Android | APK compilé | APK de test et version réduite compilés. Utilisé sur le téléphone du propriétaire |
| 8. Automatisation GitHub | Tests actifs | Les cinq vérifications passent. Le code est dans `main` ; le site est publié sur https://gipsydng3r.github.io/AIRA_L.U.M.I.A/ |
| 9. Vérification finale | Terminée | Aucun secret trouvé dans l'historique Git, routes privées refusées sans connexion, cinq vérifications GitHub réussies. L'audit des dépendances signale CVE-2026-137940 dans Pillow 13.0.0, sans correctif publié : elle touche `ImageMath`, que ni Aira ni ses bibliothèques PDF et PowerPoint n'appellent. Catalogue public d'OpenRouter lu et trié par le routeur (349 modèles) |

## Ce qui n'a pas encore été vérifié

- L'application Home Assistant est installée et fonctionne chez le propriétaire du projet (version 0.1.2, `amd64`, avec Tailscale). La version 0.2.0 y tourne aussi. La création d'images (0.3.0) a été essayée avec un service simulé, pas encore avec une vraie clé.
- 1minAI : testé avec un service simulé, jamais avec un vrai compte.
- Anthropic, OpenAI, Gemini et Ollama en accès direct : testés contre des simulations seulement.
- Aucun déploiement sur VPS. `install.sh` a été essayé en entier sur une copie neuve, avec Tailscale simulé. Le script `update.sh` n'a pas été exécuté. La pile Docker complète démarre en revanche à chaque exécution des tests sur GitHub.
- Dictée et notifications : le code existe, l'essai sur un appareil reste à faire.

## Identité

Le projet s'est appelé NEXUS AI, puis ORIA jusqu'au 28 décembre 2026. Le nom complet est AIRA L.U.M.I.A, « Aira » dans les phrases. Les identifiants techniques gardent `oria` (application Android, application Home Assistant, image, base, volumes, stockage du navigateur, formats d'export) : les changer couperait les mises à jour ou perdrait des données. Aira est un personnage original : une fée blonde en robe noire, imaginée de longue date par le propriétaire du projet, entourée de deux anneaux. L'illustration de référence, avec son costume, est fournie par le propriétaire du projet. Le logo est un tracé vectoriel.

## Limites connues

Voir [TODO.md](TODO.md).
