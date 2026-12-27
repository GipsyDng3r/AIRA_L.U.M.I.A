# ORIA Server chez toi

Pour une VM Linux sur un NAS, ou toute machine Linux qui reste allumée. ORIA Server garde ta clé OpenRouter, tes conversations et ta mémoire. L'application ORIA s'y connecte par [Tailscale](https://tailscale.com), un réseau privé entre tes appareils : ni nom de domaine, ni port à ouvrir sur la box.

**Il faut** : un système 64 bits (Debian ou Ubuntu de préférence), 2 Go de mémoire (4 Go conseillés), au moins 6 Go libres et un accès `sudo`.

## 1. Docker et Tailscale

```bash
sudo apt update && sudo apt install -y git curl openssl
curl -fsSL https://get.docker.com | sudo sh
curl -fsSL https://tailscale.com/install.sh | sudo sh
sudo tailscale up
```

La dernière commande affiche un lien : ouvre-le et connecte-toi. Si Docker ou Tailscale est déjà installé, saute sa ligne.

## 2. ORIA Server

```bash
git clone -b nexus/construction https://github.com/GipsyDng3r/NexusAI.git oria
cd oria
sudo infrastructure/scripts/install.sh
```

Le script crée les secrets, construit et démarre le serveur, puis affiche l'adresse à saisir dans l'application, du type `https://ma-vm.exemple.ts.net`. Si Tailscale demande d'activer HTTPS, ouvre le lien affiché. Tu peux relancer le script autant de fois que nécessaire.

Le nom de la machine figure alors dans le registre public des certificats. Choisis un nom qui ne dit rien de toi. Le serveur, lui, reste joignable seulement par tes appareils.

## 3. Le téléphone

1. Installe Tailscale, connecte-toi avec le même compte et active-le.
2. Ouvre ORIA et saisis l'adresse affichée par le script.
3. Crée ton compte. Le premier est administrateur et les inscriptions se ferment ensuite.
4. Dans « Modèles IA », ajoute ta clé OpenRouter. Voir [Fournisseurs](PROVIDERS.md).

## Entretien

Copie le fichier `.env` hors de la VM : sans lui, une sauvegarde ne permet pas de retrouver les clés d'API enregistrées. La mise à jour, la sauvegarde et la restauration sont décrites dans [Déploiement](DEPLOYMENT.md#entretien).

| Problème | À vérifier |
|---|---|
| L'application ne trouve pas le serveur | Tailscale est actif sur le téléphone, et la VM est allumée |
| L'adresse a été perdue | `sudo tailscale serve status` |
| Le serveur ne démarre pas | `sudo docker compose logs --tail 50 backend migrate` |
