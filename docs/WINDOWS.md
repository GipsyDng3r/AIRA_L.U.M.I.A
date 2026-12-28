# Compagnon Windows

ORIA flotte sur ton bureau, au-dessus des fenêtres. Elle utilise ton ORIA Server : même compte, même mémoire, mêmes missions. Windows 10 ou 11, 64 bits.

## Installer

1. Installe [Tailscale](https://tailscale.com/download/windows) sur le PC et connecte-le au même compte que ton serveur.
2. Lance `ORIA-Setup-x.y.z.exe`. Windows affiche « Windows a protégé votre ordinateur », car l'installateur n'est pas signé : clique sur *Informations complémentaires*, puis *Exécuter quand même*.
3. Dans la bulle, entre l'adresse de ton serveur, puis ton e-mail et ton mot de passe habituels.

Aucun réglage n'est à changer sur le serveur, `CORS_ORIGINS` compris. Une nouvelle version s'installe par-dessus l'ancienne.

## S'en servir

| Geste | Effet |
|---|---|
| Clic sur ORIA, ou `Ctrl + Maj + Espace` | ouvre ou ferme la bulle |
| Glisser ORIA | la déplace ; les clics à côté de sa silhouette passent aux fenêtres du dessous |
| Pousser ORIA contre le bord gauche ou droit de l'écran | la range : seuls ses anneaux dépassent ; un clic la fait ressortir avec la bulle, la glisser la libère |
| Clic droit sur ORIA, ou sur son icône près de l'horloge | ranger sur le côté, voix, taille, paramètres, cacher, quitter |
| Déposer, coller ou joindre un fichier dans la bulle | l'ajoute à la question (25 Mo au maximum) |

Ses anneaux s'animent quand elle réfléchit ou cherche, et battent quand elle a une nouvelle à annoncer, jusqu'à l'ouverture de la bulle. Rangée au bord, elle sort saluer toutes les 8 à 20 minutes si quelqu'un utilise le PC ; cela se coupe dans les paramètres.

Quand une mission se termine, échoue ou attend un accord, une notification s'affiche et ORIA l'annonce. Une action sensible se relit et s'autorise dans la bulle ; un plan se relit sur le site.

## Voix

Les réponses sont lues par [Supertonic 3](https://github.com/supertone-inc/supertonic), qui tourne sur le PC : ni abonnement, ni envoi du texte à un service. Cinq voix féminines sont proposées dans les paramètres. Le code, les tableaux et les adresses ne sont pas lus. Au-delà de 500 caractères, ORIA renvoie à l'écran, sauf réglage contraire. La licence du modèle interdit de s'en servir pour tromper ou usurper une identité.

## Sécurité

- Les fenêtres n'ont accès ni aux jetons ni au réseau : tout passe par le processus principal, qui vérifie chaque appel.
- Le jeton de session est chiffré par Windows pour ton compte utilisateur. Le mot de passe n'est jamais enregistré.
- Le compagnon ne clique pas, n'ouvre pas d'application et ne lit pas l'écran.

## Limites

- Pas de mode incognito : les conversations sont enregistrées sur ton serveur.
- Pas de mise à jour automatique ni de signature.
- Les missions se lancent depuis le site ou l'application, sauf si ton mode par défaut est Agent ou Mission.

## Compiler

Sur Windows, avec Node 24 :

```bash
cd apps/desktop
npm ci
npm run dist        # release/ORIA-Setup-x.y.z.exe, voix comprise (téléchargée et vérifiée)
npm test            # découpage de la parole, flux, bouche
npm run test:app    # parcours complet dans l'application, contre un faux serveur
```

Le workflow « Compagnon Windows » fait la même chose, installe le résultat sur un vrai Windows et déroule le parcours. Son détourage est produit par `infrastructure/illustrations/detourage.py`.
