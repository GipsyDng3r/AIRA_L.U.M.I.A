# État du projet

Mis à jour le 27 décembre 2026. Ce fichier est revu à la fin de chaque phase. « Vérifié » veut dire essayé réellement, de la façon indiquée.

| Phase | État | Vérification |
|---|---|---|
| 0. Audit et préparation | Terminée | Environnement et versions contrôlés |
| 1. Socle | Terminée | 198 tests backend sur de vrais PostgreSQL et Redis, images Docker construites, sauvegarde puis restauration essayées |
| 2. Interface | Terminée | Types, lint, 18 tests, 11 parcours complets dans Chrome (ordinateur et mobile, thèmes sombre et clair) |
| 3. Modèles et routeur | Terminée | Testée avec des fournisseurs simulés |
| 4. Mémoire et confidentialité | Terminée | Testée, y compris l'absence de trace en incognito |
| 5. Agents, outils et missions | Terminée | Testée avec des modèles simulés, terminal isolé éprouvé |
| 6. Documents et MCP | Terminée | Testée avec de vrais fichiers et un vrai serveur MCP de test |
| 7. Application Android | APK compilé | APK de test et version réduite compilés. Pas encore essayé sur un téléphone |
| 8. Automatisation GitHub | Tests actifs | Les cinq vérifications passent. Le code est dans `main` ; le site est publié sur https://gipsydng3r.github.io/NexusAI/ |
| 9. Vérification finale | Terminée | Aucun secret trouvé dans l'historique Git, routes privées refusées sans connexion, cinq vérifications GitHub réussies. Aucune vulnérabilité connue dans les dépendances. Catalogue public d'OpenRouter lu et trié par le routeur (349 modèles) |

## Ce qui n'a pas encore été vérifié

- L'application Home Assistant démarre, s'arrête, reprend et réagit à une panne dans un essai automatique. Elle n'a été installée sur aucun Home Assistant réel, et sa connexion à Tailscale n'a pas été essayée. L'image publiée a été construite et essayée sur `amd64` et `aarch64` par GitHub.
- Aucun appel à un vrai modèle par l'application : ni OpenRouter, ni Anthropic, OpenAI, Gemini ou Ollama. Les adaptateurs suivent leurs API publiées et sont testés contre des simulations.
- Aucun serveur déployé : ni VPS, ni VM. Seul le site est en ligne. `install.sh` a été essayé en entier sur une copie neuve, avec Tailscale simulé. Le script `update.sh` n'a pas été exécuté. La pile Docker complète démarre en revanche à chaque exécution des tests sur GitHub.
- Dictée et notifications : le code existe, l'essai sur un appareil reste à faire.

## Identité

Le projet s'appelait NEXUS AI jusqu'au 27 décembre 2026. ORIA est un personnage original, dessiné avec des modèles d'images. L'illustration de référence, avec son costume, est fournie par le propriétaire du projet. Le logo est un tracé vectoriel.

## Limites connues

Voir [TODO.md](TODO.md).
