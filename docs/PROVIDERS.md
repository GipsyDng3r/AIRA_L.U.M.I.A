# Fournisseurs d'IA

## OpenRouter

Une seule clé donne accès aux modèles de tous les grands fournisseurs, avec une seule facture.

1. Crée un compte sur https://openrouter.ai et ajoute du crédit.
2. Crée une clé sur https://openrouter.ai/keys. Fixe-lui une limite de dépense : c'est un second garde-fou, en plus des budgets de NEXUS AI.
3. Dans NEXUS AI, ouvre « Modèles IA », puis « Ajouter une clé » à côté d'OpenRouter.

NEXUS AI vérifie la clé, puis charge le catalogue et les tarifs. La clé est chiffrée dans ta base et n'est jamais renvoyée à l'interface. Ne la colle dans aucune conversation.

Autre possibilité : `OPENROUTER_API_KEY` dans le fichier `.env` du serveur. Une clé saisie dans l'interface est prioritaire.

**Incognito** : NEXUS AI demande à OpenRouter de n'utiliser que des hébergeurs sans conservation des données. Certains modèles deviennent alors indisponibles.

## Clés directes, facultatives

| Fournisseur | Où créer la clé | Variable |
|---|---|---|
| Anthropic | https://console.anthropic.com/settings/keys | `ANTHROPIC_API_KEY` |
| OpenAI | https://platform.openai.com/api-keys | `OPENAI_API_KEY` |
| Google Gemini | https://aistudio.google.com/apikey | `GEMINI_API_KEY` |

## Ollama

Voir « Modèle local » dans [DEPLOYMENT.md](DEPLOYMENT.md). `OLLAMA_BASE_URL` doit désigner une adresse privée, sinon le mode 100 % local refuse de s'activer.

## Coûts

- **Confirmé** : montant renvoyé par le fournisseur. C'est le cas d'OpenRouter.
- **Estimé** : tokens multipliés par le dernier tarif relevé. C'est le cas des clés directes.
- **Inconnu** : aucun tarif publié.

Le catalogue est relu toutes les six heures. Aucun tarif n'est écrit dans le code.

## Recherche par le sens

Sans réglage, la mémoire et les documents sont cherchés par mots. Pour chercher par le sens, définis `EMBEDDING_PROVIDER` et `EMBEDDING_MODEL`, et `LOCAL_EMBEDDING_MODEL` pour les données locales ou sensibles, qui ne sont jamais envoyées à un service externe.
