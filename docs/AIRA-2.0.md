# Aira 2.0 : le PC d'abord

Le modèle installé sur le PC répond à tout tant qu'il est joignable. La mémoire et la maison restent dans AIRA Server.

| Situation | Qui répond |
| --- | --- |
| PC joignable, depuis le PC ou Android | Le modèle du PC |
| PC éteint, ou son modèle n'y arrive pas (action annoncée mais pas faite, erreur répétée, demande trop longue) | 1minAI, sans rien demander. Aira y choisit le modèle et l'effort de réflexion selon la demande |
| 1minAI sans crédits, en panne, ou sans la fonction voulue | Un modèle gratuit d'OpenRouter, sans rien demander |
| Aucun des deux ne convient | Aira propose un modèle payant d'OpenRouter, et attend un « oui » |
| Document, image, données du PC ou demande sur la maison, quand le PC ne suffit pas | Aira demande avant d'envoyer, en nommant le service. Si ce service échoue, elle redemande pour le suivant |
| Demande explicite (« avec OpenRouter », « réponds en ligne », ou un modèle choisi à la main) | Le service demandé. « Avec OpenRouter » utilise ses modèles gratuits, un modèle choisi à la main peut être payant |
| Aira s'est trompée, ou tu lui demandes d'apprendre | Elle propose d'écrire une compétence avec 1minAI, ou sur le PC si tu réponds « oui, sur mon PC ». Sans « oui », rien ne part et rien n'est retenu |
| Souvenirs | Le modèle du PC. En ligne, ils ne partent qu'après un accord donné par ce bouton |
| Extraction de souvenirs | Le modèle du PC seulement. Elle attend s'il est éteint |
| Conversation « 100 % local » | Le modèle du PC, et lui seul |

Ce qu'elle sait faire sur place est listé dans [Compétences](COMPETENCES.md).

Restent en ligne, comme avant : les mails et l'agenda (Gemini), la création d'images, la recherche Web et les missions.

L'interrupteur « Mon PC d'abord » est dans « Modèles IA ». `LOCAL_FIRST=false` coupe la règle pour tout le serveur.

## Installer l'essai à côté d'AIRA Server

Dans Home Assistant, boutique d'applications, menu, Dépôts, ajoute `https://github.com/GipsyDng3r/AIRA_L.U.M.I.A#aira-2.0`, puis installe « AIRA 2.0 (essai) ». L'application actuelle et ses données ne changent pas. L'essai a sa propre adresse, du type `https://aira-2.exemple.ts.net`, et demande un nouveau compte et tes clés.

## Relier le PC

1. Installe [Ollama](https://ollama.com/download), puis `ollama pull qwen3.5:9b`.
2. Installe le compagnon Windows 0.9.2 ou plus récent et connecte-toi avec le compte administrateur (le premier créé).

C'est tout. Tant que le compagnon est ouvert, il garde une connexion vers AIRA Server, y reçoit les demandes et les passe à Ollama. Il n'ouvre aucun port et n'accepte que cinq chemins d'Ollama : version, liste et description des modèles, conversation, vecteurs. Un second PC connecté au même serveur prend le relais du premier.

Ollama éteint ou compagnon fermé, Aira le voit en deux secondes et demie au plus et applique le tableau ci-dessus.

Avec Docker, `OLLAMA_BASE_URL` reste possible pour un Ollama installé à côté du serveur. Il passe alors avant le compagnon.
