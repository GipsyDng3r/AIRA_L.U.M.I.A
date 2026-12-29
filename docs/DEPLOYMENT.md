# Déploiement

Deux parties indépendantes : le serveur, sur un VPS, et le site, sur GitHub Pages. Commence par le serveur.

Pour un NAS ou une machine Linux chez toi, sans nom de domaine, suis plutôt [Aira Server chez toi](NAS.md).

## 1. Le serveur

**Prérequis** : un VPS Debian ou Ubuntu, 2 Go de mémoire (4 Go conseillés, 16 Go ou plus pour un modèle local), Docker avec Compose, et un nom de domaine. Sans domaine en HTTPS, le site et l'application Android ne pourront pas joindre le serveur.

1. **Domaine** : crée un enregistrement `A` (et `AAAA` en IPv6), par exemple `api.exemple.fr`, vers l'adresse du VPS.
2. **Pare-feu** : ouvre seulement SSH, 80 et 443.

   ```bash
   sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable
   ```
3. **Code et réglages** :

   ```bash
   git clone https://github.com/GipsyDng3r/AIRA_L.U.M.I.A.git aira && cd aira
   cp .env.example .env && chmod 600 .env
   nano .env
   ```

   | Variable | Valeur |
   |---|---|
   | `SECRET_KEY`, `POSTGRES_PASSWORD`, `SANDBOX_TOKEN`, `ENCRYPTION_KEY` | quatre valeurs différentes de `openssl rand -hex 32` |
   | `API_DOMAIN` | `api.exemple.fr` |
   | `COMPOSE_PROFILES` | `https`, ou `https,local` avec Ollama |
   | `CORS_ORIGINS` | l'adresse du site, sans chemin, et `https://localhost` pour Android |

4. **Démarrage** :

   ```bash
   docker compose up -d --build
   docker compose ps
   curl https://api.exemple.fr/ready
   ```

   Caddy obtient et renouvelle le certificat tout seul. Les migrations passent avant le démarrage du serveur.
5. **Compte** : crée ton compte **tout de suite**. Le premier est administrateur et les inscriptions se ferment ensuite.

Garde une copie de `.env` hors du serveur. Sans `ENCRYPTION_KEY` (ou `SECRET_KEY` si elle est vide), les clés d'API enregistrées dans une sauvegarde sont illisibles.

### Modèle local

Avec le profil `local`, mets `OLLAMA_BASE_URL=http://ollama:11434`, puis :

```bash
docker compose exec ollama ollama pull <modèle>
```

Clique ensuite sur « Actualiser » dans « Modèles IA ». Le mode 100 % local ne s'active que si un modèle répond.

## 2. Le site

1. Dans le dépôt GitHub, ouvre *Settings*, *Pages*, et choisis *GitHub Actions* comme source.
2. Facultatif : dans *Settings*, *Secrets and variables*, *Actions*, onglet *Variables*, crée `VITE_API_URL` avec l'adresse du serveur. Sinon le site la demande au premier lancement. Elle est publique.
3. Chaque envoi sur `main` teste, compile et publie le site sur `https://<compte>.github.io/<dépôt>/`.

Avec un domaine personnalisé, crée aussi la variable `VITE_BASE_PATH` avec la valeur `/`.

GitHub Pages ne sert que des fichiers : aucune conversation ni clé n'y passe.

## Entretien

| Action | Commande |
|---|---|
| Mettre à jour | `infrastructure/scripts/update.sh` |
| Sauvegarder | `infrastructure/scripts/backup.sh` |
| Restaurer | `infrastructure/scripts/restore.sh backups/db-….dump backups/data-….tar.gz` |
| Lire les journaux | `docker compose logs -f backend worker` |
| État | `docker compose ps`, `curl https://…/ready` |

`update.sh` sauvegarde d'abord, puis récupère le code, reconstruit, migre et contrôle. Pour revenir en arrière : `git checkout <version précédente>`, `docker compose up -d --build`, puis restaure la sauvegarde si le schéma a changé.

Sauvegarde chaque nuit, à copier ailleurs que sur le VPS :

```cron
15 3 * * * cd /home/moi/aira && infrastructure/scripts/backup.sh >> /var/log/aira-backup.log 2>&1
```

Les journaux sont en JSON, une ligne par événement, sans contenu de conversation.

## Pannes courantes

| Symptôme | Cause probable |
|---|---|
| « Aucun serveur ne répond » alors que `/ready` fonctionne | L'adresse du site manque dans `CORS_ORIGINS`, puis `docker compose up -d` |
| Pas de certificat | Le domaine ne pointe pas encore vers le VPS, ou le port 80 est fermé |
| Une mission reste en file d'attente | `docker compose logs worker` |
| Aucun modèle | Clé absente ou refusée, voir [PROVIDERS.md](PROVIDERS.md) |
