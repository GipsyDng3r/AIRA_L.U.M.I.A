# Relier Gmail et Google Agenda

Aira lit tes mails et ton agenda avec **ton propre projet Google Cloud**. Il est gratuit, et aucun intermédiaire ne voit tes données. Compte environ dix minutes, une seule fois, de préférence sur un ordinateur.

Avant de commencer :

- ouvre Aira par son adresse en `https`, par exemple celle de Tailscale. Google refuse les adresses comme `192.168.1.20` ;
- ajoute une clé Google Gemini dans *Modèles IA*. Sans elle, Aira ne lit rien.

Les menus sont donnés en français puis en anglais, car Google affiche parfois l'un ou l'autre. Ne colle jamais le code secret dans une conversation.

## 1. Créer le projet

1. Ouvre https://console.cloud.google.com/projectcreate avec le compte Google dont tu veux lire les mails.
2. Donne-lui le nom `Aira`, puis clique sur **Créer** (*Create*).
3. En haut de la page, vérifie que le projet `Aira` est bien sélectionné.

## 2. Activer les deux services

1. Ouvre https://console.cloud.google.com/apis/library/gmail.googleapis.com et clique sur **Activer** (*Enable*).
2. Ouvre https://console.cloud.google.com/apis/library/calendar-json.googleapis.com et clique sur **Activer**.

## 3. Présenter l'application

1. Ouvre https://console.cloud.google.com/auth/branding et clique sur **Commencer** (*Get started*).
2. Nom de l'application : `Aira`. Adresse d'assistance : la tienne.
3. Audience : **Externe** (*External*).
4. Coordonnées : ton adresse, puis accepte les règles et clique sur **Créer**.

## 4. Éviter la déconnexion au bout de 7 jours

1. Ouvre https://console.cloud.google.com/auth/audience.
2. Sous « État de publication » (*Publishing status*), clique sur **Publier l'application** (*Publish app*) et confirme.
3. L'état doit être **En production** (*In production*).

En mode « Test », Google coupe l'accès tous les 7 jours. Ne demande pas de validation : elle n'est pas exigée pour un usage personnel ([règle de Google](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)). « En production » ne rend pas tes mails publics.

## 5. Créer l'identifiant

1. Dans Aira : *Paramètres*, « Mails et agenda Google », **Commencer**. Copie l'**adresse de retour**.
2. Ouvre https://console.cloud.google.com/auth/clients et clique sur **Créer un client** (*Create client*).
3. Type : **Application Web** (*Web application*). Nom : `Aira`.
4. Sous « URI de redirection autorisés » (*Authorized redirect URIs*), clique sur **Ajouter un URI** et colle l'adresse de retour.
5. Clique sur **Créer**. Google affiche l'**ID client** et le **code secret** : garde cette fenêtre ouverte.
6. Colle les deux dans Aira, puis **Enregistrer**.

## 6. Donner ton accord

1. Dans Aira, clique sur **Relier mon compte**, puis **Continuer chez Google**.
2. Google prévient que l'application n'est pas validée. C'est normal, c'est la tienne : **Paramètres avancés** (*Advanced*), puis **Accéder à Aira**.
3. Coche les cases des mails et de l'agenda, puis **Continuer**.
4. La page « Compte Google relié » s'affiche. Reviens dans Aira.

## Ce qu'Aira demande à Google

| Droit | Pour |
|---|---|
| `gmail.readonly` | lire les mails |
| `calendar.events.readonly` | lire les évènements |
| `calendar.calendarlist.readonly` | savoir quels agendas tu affiches, et ton fuseau horaire |

Aucun droit d'envoi, de modification ni de suppression.

## Retirer l'accès

*Paramètres*, « Mails et agenda Google », bouton de retrait. Tu peux aussi le faire chez Google : https://myaccount.google.com/connections.

Google coupe aussi l'accès si tu changes ton mot de passe ou si Aira ne s'en sert pas pendant six mois. Il suffit alors de cliquer sur **Relier mon compte**.
