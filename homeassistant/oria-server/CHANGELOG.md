# Versions

## 0.4.0

- Pages, jeux et prototypes : ORIA crée un fichier complet, que l'application affiche dans un aperçu isolé, et le relit en entier pour le modifier.
- Le début d'une conversation est résumé selon la taille des échanges, et plus seulement selon le nombre de messages. Les longs messages sont lus en entier.
- « Conversation résumée » s'affiche à l'endroit concerné, avec le résumé à consulter.

## 0.3.0

- ORIA dessine et retouche des images dans la conversation, avec la clé OpenRouter. Le prix est vérifié avant chaque image et compte dans le budget.
- Choix du modèle d'images dans « Modèles IA ».

## 0.2.0

- ORIA crée et joint de vrais fichiers : PDF, Word, Excel, PowerPoint, zip et formats texte. Ils se téléchargent depuis la conversation et la bibliothèque.
- Le rapport d'une mission joint ses fichiers.
- Nouveau fournisseur 1minAI, dont les crédits passent en premier. OpenRouter prend le relais quand ils sont épuisés.
- Lecture des présentations PowerPoint importées.

## 0.1.2

- Corrige l'adresse HTTPS, qui ne répondait jamais (`ERR_SSL_PROTOCOL_ERROR`) : il manquait les certificats racine dans l'image.
- Le journal n'annonce « Tout est prêt » qu'une fois le certificat HTTPS obtenu, et affiche sinon l'erreur de Tailscale.

## 0.1.1

- Home Assistant télécharge une image déjà construite au lieu de la construire sur place.

## 0.1.0

- Première version expérimentale.
