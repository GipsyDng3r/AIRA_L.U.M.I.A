# Compétences d'Aira : en local, en ligne, à venir

Le modèle du PC (qwen3.5:9b, carte de 8 Go) décide et rédige. Des outils programmés font les actions. L'ordre du relais est dans [Aira 2.0](AIRA-2.0.md).

## En local

| Compétence | Avec quoi |
| --- | --- |
| Discuter, expliquer, traduire, corriger, résumer, rédiger, organiser | Le modèle du PC, guidé par une méthode livrée |
| Créer un PDF, un document Word, un tableur Excel, un PowerPoint, une page HTML, un zip | `file_create`, sur le serveur |
| Calculer et analyser un tableau | `data_query`, sur le serveur |
| Lire un document et y chercher | Le serveur et le modèle du PC |
| Chercher, lire, écrire, déplacer des fichiers du PC, ouvrir et utiliser des logiciels | Le compagnon Windows, avec ton accord |
| Piloter la maison et la musique | Home Assistant, Amazon Music |
| Créer un objet 3D ou une figurine, préparer une impression | Blender, ComfyUI, OrcaSlicer |
| Se souvenir, apprendre une nouvelle compétence | La mémoire du serveur |
| Chercher sur le Web | Le modèle du PC raisonne, mais la recherche passe par Internet |

## Méthodes livrées

Dix méthodes courtes, dans `backend/app/services/skills.py` : présentation, tableur, code, dépannage, recherche et comparaison, résumé, rédaction, correction et traduction, organisation, explication. Deux au plus accompagnent une demande qui les appelle, après les consignes communes : le modèle du PC ne relit donc pas tout. Une compétence apprise avec toi passe avant.

Elles améliorent la façon de faire. Elles ne donnent pas au modèle du PC les capacités d'un très grand modèle.

## Souvent mieux en ligne

- Code long ou réparti dans plusieurs fichiers, raisonnement en nombreuses étapes, très long texte.
- Dessin d'image : OpenRouter seulement, et payant. La demande de dessin vaut accord, comme avant.
- Mails et agenda : Gemini seulement.
- Missions : elles gardent leur propre choix de modèle.

Le relais part quand le serveur constate un échec : modèle éteint ou muet, réponse vide, action annoncée mais pas faite, erreur répétée, demande trop longue. Une réponse fausse mais bien tournée ne se détecte pas : dis « réponds en ligne » ou « ta réponse ne va pas ».

## À venir, par ordre d'utilité

1. Dessiner en local avec ComfyUI, déjà installé pour les figurines.
2. Images par 1minAI, avant OpenRouter.
3. Essayer du code dans le bac à sable depuis une conversation, pour qu'Aira corrige d'après le vrai résultat.
4. Missions préparées par le modèle du PC, avec relais étape par étape.
