# Versions

## 0.1.2

- Corrige l'adresse HTTPS, qui ne répondait jamais (`ERR_SSL_PROTOCOL_ERROR`) : il manquait les certificats racine dans l'image.
- Le journal n'annonce « Tout est prêt » qu'une fois le certificat HTTPS obtenu, et affiche sinon l'erreur de Tailscale.

## 0.1.1

- Home Assistant télécharge une image déjà construite au lieu de la construire sur place.

## 0.1.0

- Première version expérimentale.
