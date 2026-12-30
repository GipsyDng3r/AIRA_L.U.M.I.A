# Aira 2.0 : le PC d'abord

Le modèle installé sur le PC répond à tout tant qu'il est joignable. La mémoire et la maison restent dans AIRA Server.

| Situation | Qui répond |
| --- | --- |
| Question depuis le PC | Le modèle du PC. En ligne sur demande (« avec OpenRouter », « réponds en ligne », ou un modèle choisi à la main) |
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
2. Dans la box, réserve une adresse fixe au PC.
3. Ollama n'écoute que le PC lui-même. Pour qu'AIRA Server le joigne, dans PowerShell en administrateur, avec l'adresse de Home Assistant à la place de `192.168.1.10` :

   ```powershell
   [Environment]::SetEnvironmentVariable("OLLAMA_HOST", "0.0.0.0", "User")
   New-NetFirewallRule -DisplayName "Aira : Ollama" -Direction Inbound -Protocol TCP -LocalPort 11434 -RemoteAddress 192.168.1.10 -Action Allow
   ```

   Ollama n'a pas de mot de passe : la règle ne laisse passer que Home Assistant. Si Windows a déjà créé une règle « ollama.exe » plus large, désactive-la.
4. Quitte Ollama depuis la barre des tâches, puis relance-le.
5. Dans Home Assistant, AIRA Server, Configuration : saisis l'adresse du PC dans « Adresse du modèle sur ton PC », puis redémarre l'application.

Une adresse Tailscale ne convient pas : AIRA Server doit joindre le PC par le réseau local.
