# Versions

## 0.7.0

- Avec le compagnon Windows, Aira peut chercher, lire, écrire, déplacer et mettre à la corbeille des fichiers de ton PC. Elle reste dans les dossiers que tu autorises, et chaque modification demande ton accord sur le PC.

## 0.6.0

- ORIA devient AIRA L.U.M.I.A, « Aira » dans les phrases. L'adresse du serveur, les comptes, les conversations et les clés ne changent pas.
- Aira parle avec son caractère : joueuse, charmeuse, un brin provocatrice, et toujours exacte.
- Nouveau personnage, avec ses expressions animées, un nouveau logo et une nouvelle icône.

## 0.5.0

- Internet dans les conversations : météo en direct, recherche Web et lecture de pages, sans autre compte que ta clé OpenRouter. Les sources s'affichent sous la réponse.
- Ta ville, pour la météo, se règle dans « Paramètres » ou se dit dans la conversation.
- Nouveau fournisseur Mistral. Les questions simples passent d'abord par ta clé Mistral, sinon OpenAI, au choix dans « Modèles IA ».
- Réponses plus rapides : les modèles ne réfléchissent plus au maximum pour une question simple.
- L'aperçu des pages s'ouvre à coup sûr, même sur un appareil lent, et la météo présente est disponible pour le compagnon Windows.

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
