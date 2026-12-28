# À faire

## Avant la version 0.1

- [x] Projet Android, icônes, permissions, signature, APK
- [x] Workflows GitHub : tests, site, APK
- [x] Documentation d'installation, de déploiement, de sécurité et de l'API
- [x] Audit des dépendances Python et JavaScript
- [x] Installation réelle sur Home Assistant, avec Tailscale
- [ ] Essai de la création d'images avec une vraie clé OpenRouter
- [ ] Essai avec un vrai compte 1minAI
- [ ] Essai de l'APK sur un appareil : connexion, dictée, photo, notifications, clavier, export
- [x] Fusion dans `main`
- [x] Activation de GitHub Pages
- [ ] Installation du serveur sur un VPS
- [ ] Clé de signature Android dans les secrets GitHub

## Limites connues

- Les images se créent dans une conversation, pas encore dans une mission, et jamais avec les crédits 1minAI.
- Les agents travaillent l'un après l'autre, dans l'ordre des dépendances.
- Les notifications n'arrivent que si l'application est ouverte ou récemment en arrière-plan.
- Sans modèle d'indexation configuré, la recherche dans la mémoire et les documents porte sur les mots, pas sur le sens.
- La recherche Web n'est pas disponible en incognito.
- L'adresse d'un serveur MCP est contrôlée avant la connexion, mais l'adresse IP n'est pas figée ensuite (DNS rebinding).
- Hors connexion, seules les données déjà chargées restent lisibles, jusqu'à la fermeture de l'application.
