# Essai du cerveau local

Première étape d'Aira 2.0 : vérifier qu'un modèle qui tourne sur le PC est assez rapide, parle bien français et choisit les bons outils. Cet essai ne change rien dans Aira et n'exécute aucune action. Il montre seulement l'outil que le modèle aurait appelé.

1. Installe [Ollama](https://ollama.com/download).
2. Dans PowerShell : `ollama pull qwen3.5:9b`
3. Ferme Blender, SolidWorks et les jeux, qui prennent la mémoire de la carte graphique.
4. Lance `essai-cerveau-local.ps1` : clic droit, puis « Exécuter avec PowerShell ».

Le résultat s'affiche et s'enregistre dans `resultat-cerveau-local.txt`, à côté du script.

Pour un modèle plus léger : `ollama pull qwen3.5:4b`, puis `.\essai-cerveau-local.ps1 -Modele qwen3.5:4b`.

Les consignes et les outils viennent du vrai code d'Aira. Après un changement, `generer.py` les recopie.

Pour savoir si une erreur se répète, change le tirage : `.\essai-cerveau-local.ps1 -Graine 8`.
