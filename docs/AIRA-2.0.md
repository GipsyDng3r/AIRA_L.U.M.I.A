# Aira 2.0 : le PC d'abord

Le modèle installé sur le PC répond à tout tant qu'il est joignable. La mémoire et la maison restent dans AIRA Server.

| Situation | Qui répond |
| --- | --- |
| Question depuis le PC | Le modèle du PC. En ligne sur demande (« avec OpenRouter », « réponds en ligne », ou un modèle choisi à la main) |
| Le modèle du PC n'y arrive pas (action annoncée mais pas faite, erreur répétée, objet 3D raté) | Aira propose un service en ligne, en le nommant. Il ne sert que si tu réponds « oui » |
| Aira s'est trompée, ou tu lui demandes d'apprendre | Elle propose d'écrire une compétence avec 1minAI, ou sur le PC si tu réponds « oui, sur mon PC ». Sans « oui », rien ne part et rien n'est retenu |
| Question depuis Android, PC joignable | Le modèle du PC |
| Question depuis Android, PC éteint | 1minAI, puis OpenRouter |
| Document, image ou données du PC, PC éteint | Aira demande avant d'envoyer, en nommant le service |
| Souvenirs | Le modèle du PC. En ligne, ils ne partent qu'après un accord donné par ce bouton |
| Extraction de souvenirs | Le modèle du PC seulement. Elle attend s'il est éteint |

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
