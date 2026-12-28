# Guide d'utilisation

## Discuter

Sous la zone de texte, trois réglages valent pour la conversation :

- **Mode** : *Chat rapide* répond directement. *Automatique* analyse la demande et choisit le modèle. Si la demande est trop grosse pour une seule réponse, Aira propose une mission et ses étapes : réponds « oui » ou touche *Lancer la mission* pour la démarrer. *Agent* peut utiliser des outils. *Mission autonome* planifie et fait travailler plusieurs agents.
- **Modèle** : laisse « Choix automatique » ou impose le tien.
- **Confidentialité** : voir plus bas.

Sous chaque réponse, le nom du modèle et son coût ouvrent le détail : raisons du choix, tentatives, souvenirs et sources utilisés. Tu peux joindre des fichiers, les déposer ou les coller.

Quand une conversation devient longue, Aira en résume le début et garde les derniers échanges mot pour mot. Le repère « Conversation résumée » montre l'endroit ; touche-le pour lire ce qu'elle a retenu. Tes messages restent dans l'historique. En incognito, rien n'est résumé : au-delà d'environ 24 000 tokens, le début de la session sort de son contexte.

Demande un prototype, un jeu ou une page (« Fais-moi un POC de… ») : Aira crée un fichier `.html` et le montre dans un aperçu, à côté de la conversation sur ordinateur et en plein écran sur téléphone avec « Voir ». Demande une modification et l'aperçu suit ; le menu « Version » revient en arrière. Si la page contient une erreur, « Corriger » la transmet à Aira. L'aperçu fonctionne sans réseau, hors quelques bibliothèques publiques : pour l'utiliser vraiment, télécharge le fichier. Rien de ce qu'il enregistre n'est gardé après sa fermeture.

Aira a accès à Internet : demande « Quel temps fait-il ? », « Quelles sont les news du jour ? » ou « Résume https://… ». Elle affiche ce qu'elle cherche, puis ses sources sous la réponse. Indique ta ville dans *Paramètres*, ou dis-la-lui une fois. La météo est gratuite ; une recherche Web coûte environ un centime de crédit OpenRouter. Les modes incognito et 100 % local restent sans Internet. Pour couper un de ces accès, ouvre *Outils et intégrations*.

Aira dessine : écris « Dessine… » ou « Génère une image de… ». Touche l'image pour l'agrandir, puis « Enregistrer » pour la garder. Demande ensuite une retouche (« fais-lui des cheveux roses »), ou joins ta propre image à modifier. Chaque image est payante, souvent quelques centimes au plus, et son coût s'affiche sous la réponse.

Aira crée aussi des fichiers : demande un PDF, un document Word, un tableau Excel, une présentation PowerPoint, un zip ou un fichier de code. Un bouton le télécharge, et sur Android ouvre le menu de partage pour l'enregistrer. Tu peux ensuite lui demander de le modifier.

## Choisir la confidentialité

| | Mémoire | Incognito | 100 % local |
|---|---|---|---|
| Conversation enregistrée sur ton serveur | oui | non | oui |
| Souvenirs utilisés | oui | non | oui |
| Envoi à un fournisseur externe | oui | oui | jamais |
| Coût enregistré | oui | oui | gratuit |

En incognito, le fournisseur reçoit quand même ton texte et applique ses propres règles de conservation. Fermer la fenêtre efface la session. Une conversation 100 % locale ne peut plus être envoyée à un modèle externe.

## Lancer une mission

Décris le résultat attendu, pas les étapes. Aira propose un plan que tu valides, puis les agents travaillent sur le serveur, même application fermée. Tu peux suspendre, reprendre ou arrêter à tout moment, et fixer un budget, une durée et un nombre d'étapes.

Une action à risque élevé (e-mail, suppression, publication) s'arrête toujours pour te montrer exactement ce qui va être fait. Ton accord vaut pour cette action précise, une seule fois.

Le rapport indique pour chaque tâche si elle a été vérifiée, non vérifiée ou jugée non conforme.

## Gérer la mémoire

Après une conversation, Aira propose des souvenirs dans « À valider ». Rien n'est retenu sans toi, sauf si tu choisis « Retenir automatiquement » dans les paramètres. Un souvenir **sensible** n'est pas envoyé à un modèle externe, sauf si tu l'autorises.

## Maîtriser les dépenses

Dans « Statistiques et coûts », fixe des limites par mois, jour, conversation ou mission, puis ce qui se passe quand elles sont atteintes. Tu es prévenu à 50, 80 et 100 %.

## Tes données

« Paramètres » permet de tout exporter, de limiter la durée de conservation, de fermer les sessions d'autres appareils et de supprimer ton compte avec toutes ses données.
