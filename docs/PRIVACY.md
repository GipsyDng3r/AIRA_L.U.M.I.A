# Où vont tes données

## Ce qui reste chez toi

Souvenirs, conversations, documents, fichiers créés, missions et réglages sont dans la base et le dossier de données d'Aira Server. Les clés API y sont chiffrées. Le navigateur et l'application Android ne gardent que l'adresse du serveur, la session et le thème.

Le compagnon Windows garde sur le PC ses réglages, les dossiers autorisés et le journal de ses actions. Ce qu'Aira apprend sur les logiciels rejoint les souvenirs du serveur, catégorie « Logiciels du PC », à partir de la version 0.7.0 du compagnon.

Les compétences qu'Aira apprend de ses erreurs sont des souvenirs, catégorie « Compétences d'Aira ». Avec ton accord, les derniers messages de la conversation partent au service qu'elle nomme pour rédiger la consigne. Les chemins de fichiers et les adresses mail en sont retirés avant l'enregistrement, mais pas avant l'envoi. Une conversation qui contient des mails ne donne jamais de compétence, et une conversation « 100 % local » la fait rédiger sur le PC.

## Ce qui sort

- **Questions** : le fournisseur choisi reçoit la question, les messages précédents utiles, des extraits de documents et quelques souvenirs. Les souvenirs « 100 % local » n'y vont jamais, les sensibles seulement si tu l'autorises.
- **Recherche Web, images, météo** : la requête, la description ou la ville partent au service concerné.
- **Dictée du site et d'Android** : elle passe par le service vocal du navigateur ou du téléphone, souvent en ligne. Sur Windows, l'écoute reste sur le PC.
- **Voix Sabrina du compagnon Windows** : le texte qu'Aira lit part chez HeyGen, par OpenRouter, avec la clé du serveur. La durée de conservation chez HeyGen n'est pas connue. Une réponse tirée de tes mails, de ton agenda, de ta maison ou, sans ton accord pour OpenRouter, de ton PC est lue par Estelle, sur le PC. Les conversations « 100 % local » aussi. Pour que rien ne sorte, choisis une autre voix dans les paramètres du compagnon.
- **Sauvegardes** : une sauvegarde de Home Assistant contient tout. Si tu l'envoies dans un cloud, tes données y vont aussi.

## Données du PC

Dès qu'une réponse utilise ce qu'Aira voit ou lit sur le PC, et pour la suite de cette conversation :

1. Seul un fournisseur de la liste « retenu » ci-dessous peut les recevoir sans accord, et seulement si le réglage « Données du PC » de *Modèles IA* confirme que ton compte est prêt.
2. Si ce fournisseur est en panne ou sans crédit, aucun autre ne prend le relais.
3. Sinon, Aira demande ton accord en nommant le fournisseur. L'accord vaut pour ce fournisseur, dans cette conversation.
4. Recherche Web et création d'images sont coupées sans accord pour OpenRouter. Aucun souvenir n'est tiré de cette conversation.

Le contrôle est refait juste avant l'envoi, dans `backend/app/privacy/policy.py`.

## Mails et agenda

Tu peux relier Gmail et Google Agenda, en lecture seule ([étapes](GOOGLE.md)). Leur contenu ne va qu'à Gemini, directement chez Google, avec une clé Google Gemini ajoutée dans *Modèles IA*. Ton serveur ne garde pas les mails : seuls restent la réponse d'Aira et l'accès, chiffré. OpenRouter ne convient pas, même pour un modèle Gemini. Sans clé ou en cas de panne, Aira s'arrête. Toute la conversation suit la règle, résumés compris ; aucun souvenir n'en est tiré, et les missions n'en reçoivent rien.

Un mail est écrit par quelqu'un d'autre. Dès qu'Aira en lit un, elle perd jusqu'à la fin de sa réponse les outils du PC, de la maison et du Web. Ensuite, dans cette conversation, elle n'agit sur le PC que si ton message le demande, et sur la maison qu'après un oui.

## Tableaux

Un fichier CSV ou Excel joint à une conversation est aussi gardé en tableau sur ton serveur, pour y faire des calculs. Il est effacé avec la conversation ou le document. Un tableau lu sur le PC ne l'est que le temps de la réponse. Les calculs se font sur le serveur, dans un programme isolé qui ne peut que lire ces tableaux ; leur description, leurs premières lignes et les résultats partent au fournisseur d'IA avec la question.

## Fournisseurs vérifiés le 29 décembre 2026

Lecture des documents publics, sans avis juridique. Un cas incertain est écarté.

| Fournisseur | Décision | Pourquoi |
|---|---|---|
| Mistral, service européen | Retenu, sous conditions | [Contrat de traitement des données](https://legal.mistral.ai/terms/data-processing-addendum/), [traitement dans l'UE et l'AELE](https://docs.mistral.ai/inference/regional-inference) |
| OpenRouter | Écarté avec l'offre actuelle | Le [routage européen](https://openrouter.ai/docs/guides/features/in-region-routing) demande l'offre [Business](https://openrouter.ai/pricing). Aira ne le gère pas encore |
| OpenAI | Écarté | Traitement hors d'Europe par défaut ; le [traitement européen](https://developers.openai.com/api/docs/guides/data-residency) passe par leur service commercial, avec une autorisation de plus pour les images |
| 1minAI | Écarté | Sa [politique](https://1min.ai/privacy) ne mentionne ni RGPD, ni contrat de traitement, ni lieu des serveurs |
| Anthropic, Google Gemini | Écartés | Non vérifiés |

### Conditions pour Mistral

- Ajouter du crédit et activer le [paiement à l'usage](https://docs.mistral.ai/admin/billing-usage/subscriptions).
- Désactiver [« Anonymous improvement data »](https://help.mistral.ai/en/articles/455207-can-i-opt-out-of-my-input-or-output-data-being-used-for-training) dans https://admin.mistral.ai, menu *Privacy*. Aira ne peut pas vérifier ce réglage : c'est toi qui le confirmes.
- Le service européen coûte 10 % de plus. Les échanges sont [gardés 30 jours](https://legal.mistral.ai/terms/privacy-policy/) contre les abus, sauf [accord particulier](https://docs.mistral.ai/admin/monitor-comply/zero-data-retention).
- Modèles admis, avec lecture d'images : [Mistral Small 4](https://docs.mistral.ai/models/mistral-small-4-0-26-03) et [Mistral Large 4](https://docs.mistral.ai/models/mistral-large-4-0.md). Aira vérifie qu'ils sont bien proposés par le service européen. Les modèles en avant-première sont exclus, car [leur usage pour l'entraînement ne peut pas être refusé](https://legal.mistral.ai/terms/commercial-terms-of-service/).
