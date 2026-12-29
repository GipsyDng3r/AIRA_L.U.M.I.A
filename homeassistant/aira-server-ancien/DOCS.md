# Quitter l'ancien nom

Cette application contient tes données, mais porte l'ancien identifiant du projet. Home Assistant ne sait pas le changer : il faut passer à la nouvelle application « AIRA Server ». Comptes, conversations, souvenirs, clés, fichiers et adresse Tailscale suivent.

1. Fais une sauvegarde de cette application dans Home Assistant (*Paramètres*, *Système*, *Sauvegardes*).
2. Onglet **Configuration** : note le nom sur Tailscale et tes autres options, active « Préparer le déménagement », enregistre, puis redémarre. Le journal finit par « Copie prête », et l'application s'arrête.
3. Désactive « Lancer au démarrage » et « Chien de garde » ici : les deux applications ne doivent jamais tourner ensemble.
4. Installe « AIRA Server », remets les mêmes options, puis démarre. Le journal annonce « Données reprises ».
5. Ouvre Aira et vérifie tes conversations et tes souvenirs. Garde l'ancienne application quelques jours, puis désinstalle-la.

**Revenir en arrière** : arrête la nouvelle application, désactive « Préparer le déménagement » ici et redémarre. Tes données d'avant y sont toujours.
