# Versions

## 2.0.0-beta.18

- Créer un objet 3D ou poser une longue question n'agrandit plus la mémoire du modèle du PC au point de déborder de la carte graphique : une réponse avait attendu 51 secondes.

## 2.0.0-beta.16

- Une question sur l'impression 3D reçoit une réponse, et rien d'autre : Aira n'efface plus un bon conseil et n'ouvre plus la fenêtre de choix d'une pièce sans que tu l'aies demandé.
- Réponses plus rapides sur le PC : les consignes communes sont relues dès le redémarrage du serveur, et un changement de souvenir ne les fait plus relire en entier.
- « Le modèle de ton PC ne répond pas » ne s'affiche plus quand il a répondu avec une commande mal écrite.

## 2.0.0-beta.15

- Mot mal entendu par la dictée : Aira garde le sujet en cours, cherche le mot qui y ressemble, et pose une courte question si elle hésite. « Dragueur » ou « driver », quand on parle d'impression 3D, veut dire « dryer ».
- Une correction comme « C'était le dryer » reprend la question précédente.
- Aira connaît le séchage du filament : températures et durées pour le PLA, le PETG, le TPU et l'ASA.

## 2.0.0-beta.14

- Relais automatique. Quand le PC est éteint ou n'y arrive pas, 1minAI reprend la demande, puis un modèle gratuit d'OpenRouter. Aira choisit toujours le modèle et l'effort selon la demande.
- Ton « oui » reste demandé pour un document, une image, des données du PC ou la maison, et pour tout modèle payant d'OpenRouter. Une conversation « 100 % local » ne part jamais.
- Si le service accepté n'a plus de crédits, Aira propose le suivant au lieu d'afficher une erreur.
- Dix méthodes livrées avec Aira : présentation, tableur, code, dépannage, recherche, résumé, rédaction, traduction, organisation, explication.

## 2.0.0-beta.13

- Quand une pièce est déjà ouverte dans OrcaSlicer, Aira lit la fenêtre elle-même au lieu de redemander le fichier.
- Donner le chemin d'une pièce ne fait plus relire toutes ses consignes au modèle du PC.
- Aira apprend de ses erreurs. Quand tu lui dis que sa réponse ne va pas, quand un service en ligne réussit là où le PC a échoué, ou quand tu lui demandes d'apprendre, elle propose d'écrire une compétence. Rien n'est envoyé ni enregistré sans ton « oui ».
- 1minAI rédige la compétence. « Oui, sur mon PC » la fait rédiger par le modèle du PC, sans rien envoyer.
- Aira te montre ce qu'elle a retenu et s'en ressert quand la situation revient. « Oublie ça » l'annule, et tout se corrige dans « Mémoire », catégorie « Compétences d'Aira ».
- Sécurité : Pillow, une bibliothèque d'images dont Aira ne se servait pas et qui a une faille sans correctif, n'est plus installée.

## 2.0.0-beta.12

- Impression 3D : Aira ne confond plus régler une pièce et construire un objet. Elle ne réclame plus le chemin d'un fichier déjà ouvert, ne conseille plus de couches impossibles, et prépare vraiment OrcaSlicer quand tu le demandes, après ton accord sur le PC.
- Parler d'impression ne fait plus relire toutes ses consignes au modèle du PC.
- Le journal indique le temps de chargement, de lecture et d'écriture du modèle du PC.
- Avec le compagnon 0.9.6 et une clé OpenRouter : voix Sabrina, en ligne et gratuite. Estelle la remplace sans Internet, et pour les mails, la maison et les données du PC.
- Avec le compagnon 0.9.6 : « Aira » est reconnue plus vite, la fin de ta question aussi, et les nombres et unités sont lus en toutes lettres.

## 2.0.0-beta.10

- Avec le compagnon 0.9.4 et ComfyUI, Aira crée des personnages 3D originaux : elle montre d'abord un dessin, puis le sculpte sur ton PC.

## 2.0.0-beta.9

- Caméras : une demande claire (« fais un snap de la caméra du bureau », « enlève son mode privacy ») est exécutée par le serveur, sans attendre le modèle.
- « Je t'y autorise » vaut un accord, et relance la demande qu'Aira venait de refuser.
- « Voilà, j'ai activé… » sans action réelle est repris, puis corrigé.

## 2.0.0-beta.8

- Ouvrir le site ou l'appli Android prépare le modèle du PC, comme le compagnon.
- Un simple « bonjour » n'attend plus la lecture de toutes les consignes quand le modèle vient de se charger.

## 2.0.0-beta.7

- Quand le modèle du PC n'arrive pas à faire ce que tu demandes, Aira propose 1minAI ou OpenRouter en disant lequel et ce qui partirait. Rien n'est envoyé sans ton « oui ».
- Un service en ligne nommé n'est jamais remplacé par un autre.
- Une image impossible faute de clé OpenRouter est annoncée clairement, avec la page où ajouter la clé.

## 2.0.0-beta.6

- Une réponse courte à une question d'Aira (« la chambre », « uniquement Home Cinéma », « 40 % ») complète la demande en cours.
- Une caméra qui a plusieurs flux n'est plus proposée plusieurs fois. Aira sait régler le mode confidentiel des caméras Tapo, et demande ton accord avant de l'enlever.
- « Allume la prise » ne vise plus les réglages de la prise, comme sa LED ou son arrêt automatique.
- Les réponses où rien n'a été fait ne sont plus relues par le modèle, qui les recopiait.
- Avec le compagnon 0.9.2, un message sans rapport avec le sujet en cours ouvre une nouvelle conversation. Un bouton ramène à la précédente.
- Une construction 3D annoncée mais jamais lancée est réessayée, puis avouée. Les morceaux qui ne se touchent pas sont recollés, ou l'objet est refusé.
- « Dessine un cube en 3D » construit l'objet dans Blender au lieu de chercher à créer une image.

## 2.0.0-beta.4

- Avec le compagnon 0.9.2, Aira lance un artiste, un titre ou un album dans Amazon Music, met en pause et change de morceau.
- Quand elle n'a rien pu faire, elle le dit au lieu de te demander de répéter.

## 2.0.0-beta.3

- Avec le modèle du PC, la première réponse arrive plus vite : consignes plus courtes, contexte stable, et modèle préparé dès que tu ouvres Aira (compagnon 0.9.1).

## 2.0.0-beta.2

- Le compagnon Windows 0.9.0 relie lui-même le modèle de ton PC : aucun port à ouvrir, aucune adresse à saisir.

## 2.0.0-beta.1

- Version d'essai, séparée d'AIRA Server : elle a ses propres comptes, souvenirs et conversations.
- Le modèle installé sur ton PC répond en premier. Depuis Android, 1minAI puis OpenRouter prennent le relais quand le PC est éteint.
- Tes souvenirs, tes documents et ce qui vient de ton PC ne partent en ligne qu'après ton accord.

## 0.11.0

- Aira pilote la maison : lumières, chauffage, volets, prises, musique, scènes, caméras. Elle demande un oui avant de toucher aux serrures, à l'alarme, au portail et au garage. Les appareils et leur état ne partent chez aucun fournisseur d'IA.
- Son caractère change : complice, espiègle, avec de la répartie. Elle agit au lieu d'expliquer et anticipe la suite en une phrase.
- Elle fait de vrais calculs sur tes fichiers Excel et CSV, et compare des scénarios (prêt, épargne, croissance).
- Avec le compagnon Windows 0.7.0, elle prend la main dans une application pour faire un réglage à ta place.
- Ce qu'elle lit sur ton PC ne part sans accord que vers un fournisseur européen conforme au RGPD, réglé dans « Modèles IA ». Sinon, elle te demande en nommant le fournisseur.
- Ce qu'elle apprend de tes logiciels est gardé sur ce serveur, dans « Mémoire ».
- Elle peut lire Gmail et Google Agenda, en lecture seule. Rien n'est actif tant que tu ne relies pas ton compte dans « Paramètres ». Leur contenu ne va qu'à Gemini, directement chez Google.
- Le compagnon Windows ouvre les réglages du site en y arrivant déjà connecté.
- Nouvelle image d'Aira sur le site et dans l'application Android. Le site est maintenant à l'adresse https://gipsydng3r.github.io/AIRA_L.U.M.I.A/
- Le nom « Aira » remplace l'ancien partout, sauf dans l'identifiant interne de cette application. Comptes, souvenirs, conversations et clés sont gardés. L'application Android a un nouvel identifiant : installe la nouvelle, saisis l'adresse de ton serveur, puis désinstalle l'ancienne.
- La base de données est mise à jour au premier démarrage.

## 0.10.2

- Depuis le compagnon Windows, Aira agit elle-même sur le PC quand tu le lui demandes, au lieu d'expliquer comment faire.
- Avec le compagnon 0.6.1, elle règle OrcaSlicer elle-même (remplissage, motif, contours, couches, supports, bordure), aussi pour tes propres pièces, sans changer tes profils.
- Cette mise à jour télécharge encore tout, environ 180 Mo. Les suivantes ne téléchargeront le plus souvent que quelques mégaoctets.

## 0.10.1

- Aira se souvient, même après un redémarrage, qu'un fournisseur n'a plus de crédit. La première question ne perd plus de temps à lui redemander. L'attente avant un nouvel essai passe de 3 heures à 24 heures au plus si les refus se répètent. « Actualiser les modèles » ou une nouvelle clé le font réessayer tout de suite.
- Le journal détaille le temps de préparation d'une réponse, étape par étape, sans aucun contenu.

## 0.10.0

- Avec le compagnon Windows 0.6.0, Aira modélise des objets 3D dans Blender, montre un aperçu et prépare leur impression dans OrcaSlicer. Rien n'est enregistré sans accord, et l'impression ne démarre jamais seule.
- Aira connaît les logiciels installés sur le PC et peut retenir comment s'en servir. Les notes restent sur le PC.

## 0.9.1

- Aira garde les adresses Internet des fournisseurs, même après un redémarrage. Quand le DNS du réseau est lent ou en panne, elle se connecte sans l'attendre et vérifie l'adresse en arrière-plan. Le certificat du fournisseur reste contrôlé à chaque connexion.
- Au tout premier démarrage de cette version, les adresses ne sont pas encore connues : une première recherche reste nécessaire.

## 0.9.0

- En mode automatique, Aira propose elle-même une mission quand une demande est trop grosse pour une seule réponse : elle affiche les étapes et demande si elle la lance. Rien ne démarre sans un accord, donné par le bouton, par écrit ou à la voix (« oui », « vas-y », « lance la mission »).
- Toute autre réponse continue la conversation normalement, et Aira n'insiste pas.
- Prend en charge l'ouverture d'applications sur le PC par le compagnon Windows, à partir de sa version 0.5.0.

## 0.8.3

- Quand Aira annonce une image, elle existe : si le modèle oublie de la créer, Aira le lui rappelle, puis la dessine elle-même. Un échec est dit clairement.
- Une image d'Aira part maintenant de son vrai dessin : même visage, mêmes ailes, mêmes anneaux, dans un style sobre.
- Un modèle imposé qui ne sait pas dessiner laisse sa place, le temps de l'image.

## 0.8.2

- Quand un éditeur refuse un modèle à travers OpenRouter, par exemple Mistral avec une offre gratuite, Aira passe à un modèle d'un autre éditeur. Avant, elle affichait à tort « clé absente ou refusée » et s'arrêtait.
- Quand plusieurs fournisseurs sont hors service (clé refusée, crédit épuisé, panne), Aira essaie tous les autres avant de renoncer. Avant, elle s'arrêtait au troisième échec, même s'il restait un fournisseur en état de répondre.
- Si aucun ne répond, le message donne la raison pour chacun.
- Si la liste des modèles ne peut pas être lue, au démarrage par exemple, Aira réessaie après une minute puis de plus en plus rarement. Avant, elle attendait six heures.
- Le journal indique pourquoi un fournisseur n'a pas répondu à cette lecture.

## 0.8.1

- Quand 1minAI tombe en panne, Aira passe tout de suite à un autre fournisseur, puis laisse 1minAI de côté cinq minutes. Avant, elle essayait jusqu'à trois de ses modèles de suite, avec une dizaine de secondes perdues à chaque fois.
- L'actualisation des modèles interroge tous les fournisseurs en même temps et enregistre par lots.
- Les écrans qui chargent plusieurs informations à la fois réutilisent leurs connexions à la base.
- Le journal précise la cause d'une panne ou d'une connexion lente, sans aucun contenu de conversation.

## 0.8.0

- Réponses plus rapides : dans une conversation, les modèles qui répondent vite sont maintenant vraiment favorisés. Ce réglage existait, mais ne s'appliquait pas par défaut.
- Un modèle qui reste muet trop longtemps est remplacé par un autre, et Aira retient lesquels sont lents. 1minAI garde la priorité tant que ses modèles répondent vite.
- Le temps réel s'affiche sous chaque réponse. Le détail distingue le premier mot, la préparation par ton serveur et les recherches.
- Un fournisseur sans crédit, comme Mistral avec un compte gratuit, est mis de côté au lieu de ralentir les questions suivantes.
- Moins d'attente sur un disque lent : la base n'attend plus l'écriture physique à chaque étape. Une coupure de courant peut faire perdre la dernière seconde.

## 0.7.0

- Avec le compagnon Windows, Aira peut chercher, lire, écrire, déplacer et mettre à la corbeille des fichiers de ton PC. Elle reste dans les dossiers que tu autorises, et chaque modification demande ton accord sur le PC.

## 0.6.0

- Le projet prend son nom définitif : AIRA L.U.M.I.A, « Aira » dans les phrases. L'adresse du serveur, les comptes, les conversations et les clés ne changent pas.
- Aira parle avec son caractère : joueuse, charmeuse, un brin provocatrice, et toujours exacte.
- Nouveau personnage, avec ses expressions animées, un nouveau logo et une nouvelle icône.

## 0.5.0

- Internet dans les conversations : météo en direct, recherche Web et lecture de pages, sans autre compte que ta clé OpenRouter. Les sources s'affichent sous la réponse.
- Ta ville, pour la météo, se règle dans « Paramètres » ou se dit dans la conversation.
- Nouveau fournisseur Mistral. Les questions simples passent d'abord par ta clé Mistral, sinon OpenAI, au choix dans « Modèles IA ».
- Réponses plus rapides : les modèles ne réfléchissent plus au maximum pour une question simple.
- L'aperçu des pages s'ouvre à coup sûr, même sur un appareil lent, et la météo présente est disponible pour le compagnon Windows.

## 0.4.0

- Pages, jeux et prototypes : Aira crée un fichier complet, que l'application affiche dans un aperçu isolé, et le relit en entier pour le modifier.
- Le début d'une conversation est résumé selon la taille des échanges, et plus seulement selon le nombre de messages. Les longs messages sont lus en entier.
- « Conversation résumée » s'affiche à l'endroit concerné, avec le résumé à consulter.

## 0.3.0

- Aira dessine et retouche des images dans la conversation, avec la clé OpenRouter. Le prix est vérifié avant chaque image et compte dans le budget.
- Choix du modèle d'images dans « Modèles IA ».

## 0.2.0

- Aira crée et joint de vrais fichiers : PDF, Word, Excel, PowerPoint, zip et formats texte. Ils se téléchargent depuis la conversation et la bibliothèque.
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
