# Aira Server

Le serveur d'Aira, ton assistante IA personnelle. Il contient tout ce qu'il faut : la base, le serveur et une adresse HTTPS privée fournie par Tailscale. L'application Aira s'y connecte depuis ton téléphone ou un navigateur.

**Il faut** Home Assistant OS sur un système 64 bits, environ 1 Go de mémoire disponible, 5 Go libres, et un compte [Tailscale](https://tailscale.com).

## Installation

1. Ajoute ce dépôt dans la boutique d'applications, puis installe « AIRA Server ». Home Assistant télécharge environ 330 Mo.
2. Active « Chien de garde », puis démarre l'application.
3. Ouvre l'onglet **Journal**. Un lien de connexion Tailscale s'affiche : ouvre-le et autorise la machine. Si un second lien propose d'activer HTTPS, ouvre-le aussi.
4. Le journal affiche ensuite l'adresse à saisir dans Aira, du type `https://oria.exemple.ts.net`.
5. Sur ton téléphone, installe Tailscale avec le même compte et active-le. Ouvre Aira, saisis l'adresse et crée ton compte **tout de suite** : le premier est administrateur.
6. Dans « Modèles IA », ajoute ta clé OpenRouter.

L'application Tailscale de Home Assistant n'est pas nécessaire : Aira Server a sa propre adresse.

## Ce qui change par rapport à l'installation avec Docker

- Les agents ne peuvent pas exécuter de code. Ce terminal demande un conteneur isolé, qu'une application Home Assistant ne peut pas créer. Les autres outils fonctionnent.
- Il n'y a pas de modèle local intégré.

## Piloter la maison

Aira peut commander tes appareils et lire leur état, sans réglage. Elle utilise pour cela l'accès à Home Assistant que cette application demande. Seul le compte administrateur d'Aira en profite, et les serrures, l'alarme, le portail et le garage attendent toujours ton accord. Pour couper cet accès, ouvre *Outils et intégrations* dans Aira et interdis les outils « Maison ».

## Sauvegarde

Les sauvegardes de Home Assistant contiennent tes conversations, ta mémoire et les clés de chiffrement de l'application. Protège-les par un mot de passe. Aira Server s'arrête quelques instants pendant la sauvegarde.

## Problèmes

| Problème | À vérifier |
|---|---|
| Aira ne trouve pas le serveur | Tailscale est actif sur le téléphone, et le journal affiche « Tout est prêt » |
| « Pas encore de certificat HTTPS » dans le journal | « MagicDNS » et « HTTPS Certificates » sont activés dans la [console Tailscale](https://login.tailscale.com/admin/dns) |
| « Nouvel essai dans une minute » dans le journal | HTTPS est activé dans la console Tailscale, et Home Assistant a accès à Internet |
| La machine disparaît de Tailscale après quelques mois | Désactive l'expiration de sa clé dans la console Tailscale, ou rouvre le lien du journal |
