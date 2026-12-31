# Compagnon Windows

Aira flotte sur ton bureau, au-dessus des fenêtres. Elle utilise ton Aira Server : même compte, même mémoire, mêmes missions. Windows 10 ou 11, 64 bits.

## Installer

1. Installe [Tailscale](https://tailscale.com/download/windows) sur le PC et connecte-le au même compte que ton serveur.
2. Lance `Aira-Setup-x.y.z.exe`. Windows affiche « Windows a protégé votre ordinateur », car l'installateur n'est pas signé : clique sur *Informations complémentaires*, puis *Exécuter quand même*.
3. Dans la bulle, entre l'adresse de ton serveur, puis ton e-mail et ton mot de passe habituels.

Aucun réglage n'est à changer sur le serveur, `CORS_ORIGINS` compris. Une nouvelle version s'installe par-dessus l'ancienne.

## S'en servir

| Geste | Effet |
|---|---|
| Clic sur Aira, ou `Ctrl + Maj + Espace` | ouvre ou ferme la bulle |
| Glisser Aira | la déplace ; les clics à côté de sa silhouette passent aux fenêtres du dessous |
| Pousser Aira contre le bord gauche ou droit de l'écran | la range : seuls une aile et ses anneaux dépassent ; un clic la fait ressortir avec la bulle, la glisser la libère |
| Dire « Aira », puis sa question | elle écoute, affiche ce qu'elle comprend et répond ; « Aira, stop » la fait taire |
| Double-clic sur Aira, ou lui dire « danse » | elle danse une dizaine de secondes, si elle n'est pas rangée au bord |
| Clic droit sur Aira, ou sur son icône près de l'horloge | ranger sur le côté, voix, écoute, accès au PC, taille, paramètres, cacher, quitter |
| Déposer, coller ou joindre un fichier dans la bulle | l'ajoute à la question (25 Mo au maximum) |

Elle respire, change de posture, parle avec les mains et sa bouche suit le son de sa voix. Si les effets d'animation de Windows sont coupés, elle garde la pose.

Ses anneaux s'animent quand elle réfléchit ou cherche, et battent quand elle a une nouvelle à annoncer, jusqu'à l'ouverture de la bulle. Rangée au bord, elle sort saluer toutes les 8 à 20 minutes si quelqu'un utilise le PC ; cela se coupe dans les paramètres.

Quand une mission se termine, échoue ou attend un accord, une notification s'affiche et Aira l'annonce. Une action sensible se relit et s'autorise dans la bulle ; un plan se relit sur le site.

## Voix

Les réponses sont lues par Sabrina, une voix de [HeyGen](https://openrouter.ai/heygen) produite en ligne par la version gratuite d'OpenRouter. Il faut une clé OpenRouter dans *Modèles IA*, sur le site d'Aira ; elle reste sur le serveur. La version payante n'est jamais utilisée. La version gratuite accepte 20 demandes par minute, et 50 ou 1 000 par jour selon le compte. Le texte lu sort donc de chez toi ([détails](PRIVACY.md)). Sans Internet, sans clé, au-delà de la limite ou pour un contenu privé, Estelle prend le relais, et les paramètres disent pourquoi.

Estelle est une voix française de [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) (Kyutai), qui tourne sur le PC : ni abonnement, ni envoi du texte à un service. Elle commence à parler avant d'avoir fini de calculer la phrase. Cinq autres voix du PC, de [Supertonic 3](https://github.com/supertone-inc/supertonic), restent proposées dans les paramètres, avec un réglage de vitesse qu'Estelle n'a pas. Si Estelle ne démarre pas (processeur sans AVX2, par exemple), l'une d'elles la remplace. Le code, les tableaux et les adresses ne sont pas lus. Au-delà de 500 caractères, Aira renvoie à l'écran, sauf réglage contraire. Les licences des modèles interdisent de s'en servir pour tromper ou usurper une identité.

*Volume de sa voix*, dans les paramètres, règle Aira sans toucher au volume du PC ni des autres programmes : de 20 à 200 %, où elle s'entend nettement plus fort sans saturer.

## Écoute

Répondre à « Aira » s'active dans les paramètres. La première fois, le PC télécharge le modèle français de [Kroko ASR](https://huggingface.co/Banafo/Kroko-ASR) (57 Mo), gratuit pour un usage non commercial et donc non fourni avec l'installateur. Un micro reste affiché aux pieds d'Aira tant qu'il est ouvert ; le menu du clic droit le coupe.

Le micro se choisit au même endroit, avec son niveau sonore et la dernière phrase entendue. S'il est débranché, Aira écoute avec celui de Windows, puis reprend le tien à son retour. Si elle réagit mal à son nom, « Lui apprendre ma voix » te le fait dire trois fois.

La partie « Serveur » des paramètres ouvre dans ton navigateur les pages des clés API, des outils et des réglages. Tu y arrives déjà connecté : le compagnon passe un code valable une minute, qui ne sert qu'une fois.

Quiconque parle près du PC peut l'appeler, une vidéo aussi. Une action sensible demande toujours un clic.

## Accès au PC

Aira peut chercher, lire et ranger des fichiers, ouvrir des dossiers, lancer des applications et saisir du texte, à ces conditions :

- Aucun dossier n'est ouvert au départ. Elle demande quand elle en a besoin, et tu choisis le dossier. Un disque entier, ton dossier utilisateur, Windows et les données des applications ne peuvent pas être autorisés.
- Les fichiers dont le nom annonce des mots de passe, des clés ou des codes, et ceux qui contiennent une clé privée, restent bloqués. Un mot de passe noté dans un fichier au nom banal ne se repère pas : ne lui ouvre pas ce dossier.
- Créer, modifier, déplacer ou supprimer demande ton accord à chaque fois, avec le contenu sous les yeux. Les suppressions et les anciennes versions vont dans la corbeille.
- Elle peut ouvrir un dossier dans l'Explorateur, ou y montrer un fichier sans le lancer. Le dossier utilisateur, le Bureau, Documents, Téléchargements, Images, Musique et Vidéos s'ouvrent ainsi sans être autorisés : tu les vois, elle n'en lit rien.
- Elle lance une application du menu Démarrer, par son nom, sans commande ni argument. Elle dit ce qu'elle ouvre, sans attendre de clic.
- « Trouve-moi une lampe de bureau » : elle cherche, dit ce qu'elle a retenu et ouvre la page dans ton navigateur, sans attendre de clic. Le serveur n'accepte qu'une adresse trouvée par une recherche ou donnée par toi : une page piégée ne peut pas lui en faire composer une qui contiendrait tes données.
- Elle connaît les logiciels du menu Démarrer. Quand tu lui demandes de l'aide sur l'un d'eux, elle peut lire sa documentation sur Internet et te proposer d'en retenir l'essentiel. Ces notes rejoignent tes souvenirs, sur ton serveur, et s'effacent dans les paramètres. Aira les relit quand tu parles du logiciel : le modèle utilisé les reçoit alors, quel que soit son fournisseur.
- Elle saisit un texte là où se trouve ton curseur. La carte d'accord montre le texte exact et la fenêtre visée, sauf dans une application que tu as autorisée durablement. Elle n'appuie jamais sur Entrée. Terminaux, boîtes de dialogue, Explorateur, coffres de mots de passe, programmes en administrateur et champs de mot de passe restent fermés ; un champ que Windows ne sait pas décrire aussi.
- Elle prend la main dans une application quand tu lui demandes d'y vérifier ou d'y changer quelque chose. Voir plus bas.
- Les paramètres listent les dossiers autorisés et tout ce qu'elle a ouvert ou changé. *Accès au PC*, dans le menu du clic droit, coupe tout.

Elle n'écrit que du texte, jamais un programme ni un script Windows, quand elle crée un fichier. Ce qu'elle lit ne part sans ton accord que vers un [fournisseur vérifié](PRIVACY.md), ou vers un modèle local. Sinon, elle te demande, en nommant le fournisseur. Il faut un serveur en version 0.7.0 ou plus récente ; ouvrir un dossier, lancer une application et saisir du texte demandent la version publiée après le compagnon 0.5.0, ouvrir une page Web et prendre la main dans une application celle publiée après le 0.6.1.

## Prendre la main dans une application

« Vérifie quel micro utilise Discord », « mets le remplissage à 20 % dans mon logiciel » : Aira dit ce qu'elle va faire, lit la fenêtre, change d'onglet, ouvre les menus et te répond. Pendant ce temps, les bords de l'écran brillent et « Aira travaille » s'affiche en haut.

- **Arrêter** : le bouton en haut de l'écran, ou bouger la souris pendant qu'elle la déplace.
- **Ton accord** est demandé avant chaque changement : case, choix dans une liste, champ, bouton qui agit. Le compagnon en décide d'après l'élément visé, pas le modèle. Un bouton qu'il ne reconnaît pas demande aussi un accord, avec l'image de l'endroit.
- **Pour cette session** ou **Toujours autoriser**, sur la carte, valent pour les clics et la saisie dans cette application. La session finit quand Aira se ferme ou quand tu coupes l'accès au PC. Les paramètres listent ces applications, avec un bouton *Retirer*. Aira redemande quand même avant ce qui se rattrape mal (supprimer, envoyer, publier, installer, imprimer…), et chaque fois dans un navigateur. Le reste repose sur le nom des boutons : n'autorise pour toujours qu'une application où une erreur serait sans gravité.
- **Jamais** un mot de passe, une clé, un achat ni un paiement, même si tu acceptes. Navigateurs, terminaux, Explorateur, outils système, coffres de mots de passe et programmes en administrateur restent fermés.
- **Ce qui part vers le modèle** : le texte de la fenêtre et, s'il ne suffit pas, l'image de cette seule fenêtre, sans les autres ni le bureau. Seulement vers un [fournisseur vérifié](PRIVACY.md), ou après ton accord. Une fenêtre peut montrer des messages privés : ouvre la bonne rubrique avant de demander.
- Le contenu dessiné par l'application elle-même, comme la vue 3D d'un logiciel, est mal décrit par Windows. Aira se sert alors de l'image et peut se tromper d'endroit : regarde la carte avant d'accepter.

## Objets 3D

« Aira, fais-moi un crochet de 4 cm pour une étagère de 18 mm » : elle décrit l'objet, [Blender](https://www.blender.org) 4.2 ou plus récent le construit sans ouvrir sa fenêtre, et son aperçu s'affiche avec ses dimensions. *Enregistrer* le range dans `Documents\Aira 3D`, en STL et en fichier Blender. « Plus grand », « ajoute mon prénom dessus » repartent de l'objet précédent.

« Fais-moi une figurine de dragon » : pour un personnage, un animal ou une créature, Aira se sert de ton [ComfyUI](https://www.comfy.org), installé avec Comfy Desktop, avec l'extension [ComfyUI-3D-rocm](https://github.com/TwelveNights/ComfyUI-3D-rocm), le modèle TripoSG et un modèle d'images Animagine XL. Elle ne les installe pas elle-même. Elle dessine d'abord un personnage original et te montre l'image : *Le faire en 3D*, *Une autre image* ou *Annuler*. La sculpture prend ensuite environ quatre minutes sur une RX 5700 XT, puis Blender prépare le STL, avec un socle s'il risque de basculer. Tu peux aussi partir de ton propre dessin, de face, sur un fond uni. Aira ne copie pas les personnages connus : elle en propose un à elle.

Pendant ce travail, la carte graphique est entièrement prise : le modèle du PC est mis en pause, puis ramené. ComfyUI doit être fermé avant de commencer. Aira en lance un à part, que seul ce PC peut joindre, sans toucher à tes images ni à tes réglages, et le ferme à la fin. *Arrêter la création* rend la carte tout de suite.

« Imprime-le en PETG » prépare l'impression avec [OrcaSlicer](https://www.orcaslicer.com) 2.5 ou plus récent et tes propres profils d'imprimante, de filament et de qualité. Aira annonce la durée et le filament nécessaires, puis ouvre OrcaSlicer avec l'objet et les bons réglages. C'est toi qui lances l'impression. Le G-code est aussi enregistré à côté du STL.

« Mets 80 % de remplissage cubique et 6 contours » : elle fait le réglage elle-même. Remplissage, motif, contours, couches du dessus et du dessous, hauteur de couche, supports et bordure se changent pour cette pièce seulement. Tes profils restent tels quels : OrcaSlicer affiche ces valeurs dans le projet ouvert. Cela marche aussi avec tes propres pièces en STL, 3MF ou OBJ, que tu choisis dans une fenêtre. Un modèle SolidWorks doit d'abord être exporté en STL. Aira ouvre un nouveau projet : elle ne modifie pas celui qui est déjà ouvert à l'écran.

- Le modèle n'écrit jamais de programme : il donne des formes et des mesures, vérifiées sur le PC, puis assemblées par un script fixe livré avec Aira.
- Aira lit le nom de tes profils OrcaSlicer, qui part vers le modèle, avec la même règle que tes fichiers. Leur contenu, dont une adresse ou une clé d'imprimante, reste sur le PC et n'est jamais modifié.
- Elle réussit les objets utiles et les formes simples : boîtes, supports, crochets, plaques, engrenages, vases, petits personnages ronds. Un visage ou une figurine détaillée dépasse ses moyens.
- Mesure et vérifie avant d'imprimer une pièce qui porte une charge ou qui s'ajuste à une autre.

## Tenue

Par défaut, sa tenue suit la météo : combinaison de surf par ciel dégagé en journée, imperméable s'il pleut ou s'il y a de l'orage, pull et jupe par temps gris, sous la neige ou la nuit, et robe noire quand la météo est inconnue. La ville se règle dans les paramètres ; sans elle, celle du compte est prise. Il faut Aira Server 0.5.0 ou plus récent. Une tenue peut aussi être imposée.

## Sécurité

- Les fenêtres n'ont accès ni aux jetons ni au réseau : tout passe par le processus principal, qui vérifie chaque appel.
- Le jeton de session est chiffré par Windows pour ton compte utilisateur. Le mot de passe n'est jamais enregistré.
- Le son du micro est lu sur le PC, sans être enregistré ni envoyé. Seul le texte de la question posée après « Aira » part vers ton serveur. L'écoute est coupée tant que tu ne l'actives pas.
- L'emplacement réel de chaque fichier est vérifié sur le PC : ni raccourci ni « .. » ne permet de sortir d'un dossier autorisé. Le serveur ne connaît que le nom des dossiers.
- Une page Web ou un document peut contenir des consignes piégées. Aira les traite comme des données, et tes accords restent le dernier rempart : lis ce que tu autorises.
- Le compagnon ne lit une fenêtre et n'y clique que pendant une demande, bords de l'écran allumés. Il ne filme jamais l'écran.

## Limites

- Pas de mode incognito : les conversations sont enregistrées sur ton serveur.
- Pas de mise à jour automatique ni de signature.
- Les missions se lancent depuis le site ou l'application, sauf si ton mode par défaut est Agent ou Mission.

## Compiler

Sur Windows, avec Node 24 :

```bash
cd apps/desktop
npm ci
npm run dist        # release/Aira-Setup-x.y.z.exe, voix comprise (téléchargée et vérifiée)
npm test            # découpage de la parole, flux, bouche
npm run test:app    # parcours complet dans l'application, contre un faux serveur
```

Le workflow « Compagnon Windows » fait la même chose, installe le résultat sur un vrai Windows et déroule le parcours. Ses ailes et ses tenues sont découpées par `detourage.py` et `decoupe.py`, dans `infrastructure/illustrations`.
