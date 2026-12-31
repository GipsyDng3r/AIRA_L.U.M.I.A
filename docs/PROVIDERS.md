# Fournisseurs d'IA

## OpenRouter

Une seule clé donne accès aux modèles de tous les grands fournisseurs, avec une seule facture.

1. Crée un compte sur https://openrouter.ai et ajoute du crédit.
2. Crée une clé sur https://openrouter.ai/keys. Fixe-lui une limite de dépense : c'est un second garde-fou, en plus des budgets d'Aira.
3. Dans Aira, ouvre « Modèles IA », puis « Ajouter une clé » à côté d'OpenRouter.

Aira vérifie la clé, puis charge le catalogue et les tarifs. La clé est chiffrée dans ta base et n'est jamais renvoyée à l'interface. Ne la colle dans aucune conversation.

Autre possibilité : `OPENROUTER_API_KEY` dans le fichier `.env` du serveur. Une clé saisie dans l'interface est prioritaire.

**Incognito** : Aira demande à OpenRouter de n'utiliser que des hébergeurs sans conservation des données. Certains modèles deviennent alors indisponibles.

**Images** : Aira dessine et retouche avec la même clé, par [l'API d'images d'OpenRouter](https://openrouter.ai/docs/guides/overview/multimodal/image-generation). Elle demande le tarif du modèle avant chaque image, réserve ce montant sur le budget, puis enregistre le coût confirmé. En automatique, le modèle suit la stratégie de la conversation ; « Modèles IA » permet d'en imposer un. Si un modèle est en panne, elle essaie le suivant ; s'il refuse la description, elle s'arrête. En incognito, seuls deux modèles sans conservation des données sont utilisés, et l'image n'existe que sur l'appareil. Le mode 100 % local n'en crée pas. La liste des modèles est dans `backend/app/services/images.py`.

## 1minAI, facultatif

Crée une clé dans ton compte sur https://app.1min.ai/, puis enregistre-la dans *Modèles IA* (ou `ONEMIN_API_KEY`). Aira utilise alors tes crédits en premier, dès qu'un de ses modèles est au niveau de la demande. L'interrupteur « Utiliser d'abord mes crédits 1minAI » désactive cette priorité.

- Avec un modèle sur le PC, 1minAI ne sert qu'en relais, et OpenRouter après lui, avec ses modèles gratuits. Voir [Aira 2.0](AIRA-2.0.md).
- Crédits épuisés : OpenRouter prend le relais dans la même réponse, et 1minAI n'est réessayé qu'après 30 minutes.
- Le service ne communique pas le coût en crédits. Aira affiche un équivalent en dollars, d'après le tarif du même modèle chez OpenRouter. Il compte dans tes budgets comme un coût estimé.
- Limites du service : texte seulement, 100 000 caractères et 200 messages par requête. Les demandes avec image ou plus longues passent par OpenRouter.
- Mode incognito : 1minAI conserve les échanges et ne propose pas de l'éviter. Il n'y est donc jamais utilisé.

Écrit d'après [sa documentation](https://docs.1min.ai/docs/api/openai-compatible) et testé avec un service simulé, pas encore avec un vrai compte.

## Mistral, facultatif

Crée une clé sur https://console.mistral.ai/api-keys, puis enregistre-la dans *Modèles IA* (ou `MISTRAL_API_KEY`).

- **Crédit** : une clé d'un compte gratuit est refusée tant que le compte n'a pas de crédit prépayé (erreur 402, constatée le 28 décembre 2026). Aira met alors ce fournisseur de côté pendant trois heures. Après avoir ajouté du crédit, actualise le registre dans *Modèles IA* pour qu'il soit réessayé tout de suite.

- **Questions simples** : questions courantes, météo, traductions et textes courts passent d'abord par Mistral, sinon par ta clé OpenAI. Le réglage « Questions simples » de *Modèles IA* impose l'un des deux ou coupe cette priorité. Le reste suit l'ordre habituel, et un autre fournisseur prend le relais en cas de panne ou de débit limité.
- **Données** : Mistral [peut utiliser les échanges pour s'entraîner](https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models). Pour refuser, ouvre https://admin.mistral.ai, menu *Privacy*, et désactive *Anonymous improvement data*. Ce refus ne vaut pas pour les modèles en avant-première, comme Mistral 5 Nano. Aira n'utilise jamais Mistral en incognito.
- **Données du PC** : voir [PRIVACY.md](PRIVACY.md).
- **OpenAI** : il faut une clé d'API avec du crédit. Un abonnement ChatGPT n'en fournit pas.

Écrit d'après [sa documentation](https://docs.mistral.ai/api/endpoint/chat) et testé avec un service simulé, pas encore avec un vrai compte.

## Internet

- **Météo** : [Open-Meteo](https://open-meteo.com/), sans compte, pour un usage personnel. Seul le nom de la ville, puis sa position, lui sont envoyés. Les lieux viennent de GeoNames.
- **Recherche Web** : [l'outil de recherche d'OpenRouter](https://openrouter.ai/docs/guides/features/server-tools/web-search), avec ta clé. Un petit modèle lance la recherche ; il ne reçoit que la requête, jamais la conversation. Le coût confirmé compte dans tes budgets. `SEARCH_PROVIDER` permet de prendre Tavily, Brave ou SearXNG à la place, ou `none` pour couper la recherche.
- **Lecture d'une page** : ton serveur la télécharge lui-même. En conversation, Aira ne lit que les adresses que tu as écrites ou qu'une recherche a trouvées.

## Clés directes, facultatives

| Fournisseur | Où créer la clé | Variable |
|---|---|---|
| Anthropic | https://console.anthropic.com/settings/keys | `ANTHROPIC_API_KEY` |
| OpenAI | https://platform.openai.com/api-keys | `OPENAI_API_KEY` |
| Google Gemini | https://aistudio.google.com/apikey | `GEMINI_API_KEY` |

## Ollama

Voir « Modèle local » dans [DEPLOYMENT.md](DEPLOYMENT.md). `OLLAMA_BASE_URL` doit désigner une adresse privée, sinon le mode 100 % local refuse de s'activer.

## Temps de réponse

Beaucoup de modèles réfléchissent longuement par défaut. Pour une demande peu complexe, Aira leur demande une réflexion légère et préfère, chez OpenRouter, les hébergeurs qui répondent vite. Les demandes difficiles gardent la réflexion complète.

## Coûts

- **Confirmé** : montant renvoyé par le fournisseur. C'est le cas d'OpenRouter.
- **Estimé** : tokens multipliés par le dernier tarif relevé. C'est le cas des clés directes et de 1minAI.
- **Inconnu** : aucun tarif publié.

Le catalogue est relu toutes les six heures. Aucun tarif n'est écrit dans le code.

## Recherche par le sens

Sans réglage, la mémoire et les documents sont cherchés par mots. Pour chercher par le sens, définis `EMBEDDING_PROVIDER` et `EMBEDDING_MODEL`, et `LOCAL_EMBEDDING_MODEL` pour les données locales ou sensibles, qui ne sont jamais envoyées à un service externe.
