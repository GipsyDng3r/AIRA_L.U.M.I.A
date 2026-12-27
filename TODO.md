# À faire

## Avant la version 0.1

- [ ] Projet Android, icônes, permissions, signature, APK
- [ ] Workflows GitHub : tests, site, APK
- [ ] Documentation d'installation, de déploiement, de sécurité et de l'API
- [ ] Audit des dépendances Python et JavaScript
- [ ] Essai avec un vrai compte OpenRouter
- [ ] Essai de l'APK sur un appareil

## Limites connues

- Les agents travaillent l'un après l'autre, dans l'ordre des dépendances.
- Les notifications n'arrivent que si l'application est ouverte ou récemment en arrière-plan.
- Sans modèle d'indexation configuré, la recherche dans la mémoire et les documents porte sur les mots, pas sur le sens.
- La recherche Web n'est pas disponible en incognito.
- L'adresse d'un serveur MCP est contrôlée avant la connexion, mais l'adresse IP n'est pas figée ensuite (DNS rebinding).
- Hors connexion, seules les données déjà chargées restent lisibles, jusqu'à la fermeture de l'application.
