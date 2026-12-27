# État du projet

Mis à jour le 27 décembre 2026. Ce fichier est revu à la fin de chaque phase. « Vérifié » veut dire essayé réellement, de la façon indiquée.

| Phase | État | Vérification |
|---|---|---|
| 0. Audit et préparation | Terminée | Environnement et versions contrôlés |
| 1. Socle | Terminée | 196 tests backend sur de vrais PostgreSQL et Redis, images Docker construites, sauvegarde puis restauration essayées |
| 2. Interface | Terminée | Types, lint, 18 tests, 11 parcours complets dans Chrome (ordinateur et mobile, thèmes sombre et clair) |
| 3. Modèles et routeur | Terminée | Testée avec des fournisseurs simulés |
| 4. Mémoire et confidentialité | Terminée | Testée, y compris l'absence de trace en incognito |
| 5. Agents, outils et missions | Terminée | Testée avec des modèles simulés, terminal isolé éprouvé |
| 6. Documents et MCP | Terminée | Testée avec de vrais fichiers et un vrai serveur MCP de test |
| 7. Application Android | À faire | |
| 8. Automatisation GitHub | À faire | |
| 9. Vérification finale | À faire | |

## Ce qui n'a pas encore été vérifié

- Aucun appel à un vrai modèle : ni OpenRouter, ni Anthropic, OpenAI, Gemini ou Ollama. Les adaptateurs suivent leurs API publiées et sont testés contre des simulations.
- Aucun déploiement : ni GitHub Pages, ni VPS. Le script `update.sh` n'a pas été exécuté.
- Dictée et notifications : le code existe, l'essai sur un appareil reste à faire.

## Limites connues

Voir [TODO.md](TODO.md).
