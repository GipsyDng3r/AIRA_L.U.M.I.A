"""Compétences livrées avec Aira : des méthodes courtes, dans le format de celles qu'elle apprend (`learn.py`).

Le modèle du PC lit environ 230 tokens par seconde et n'en garde que 8192 : une méthode n'accompagne que les demandes qui
l'appellent, après les consignes communes. Une compétence apprise avec l'utilisateur passe toujours avant.
"""

import re

_MAKE = r"(fai[st]\w*|cr[ée]+\w*|[ée]cri\w*|r[ée]dig\w*|pr[ée]par\w*|g[ée]n[èeé]r\w*|veux|voudrais|faudrait|aide\w*|besoin)"


def _skill(when: str, title: str, do: str, avoid: str) -> tuple[re.Pattern[str], str]:
    return re.compile(when, re.I | re.S), f"{title}\nÀ faire : {do}\nÀ éviter : {avoid}"


# De la plus précise à la plus générale : les premières reconnues sont gardées.
BASE = (
    _skill(
        r"\b(powerpoint|pptx?|diapo\w*|slides?|diaporama)\b",
        "Présentation",
        "une idée par diapositive, avec un titre qui énonce la conclusion et 3 à 5 puces de 10 mots. Ouvre par l'enjeu, "
        "ferme par la décision ou la suite. 6 à 10 diapositives sauf demande contraire. Crée le fichier sans attendre.",
        "les paragraphes, et les chiffres inventés : écris « à compléter ».",
    ),
    _skill(
        r"\b(excel|xlsx?|tableurs?|feuille de calcul)\b",
        "Tableur",
        "une ligne par élément, une colonne par information, les hypothèses à part. Mets des formules pour tout ce qui se "
        "calcule, un total, et les unités dans les en-têtes. Compte les lignes pour que chaque plage soit exacte.",
        "les résultats tapés à la main et les totaux qui se comptent eux-mêmes.",
    ),
    _skill(
        r"\b(traceback|exception|stack ?trace|bug|debug\w*|d[ée]bog\w*|ne compile|script|fonction|regex|python|javascript|"
        r"typescript|powershell|yaml|sql)\b",
        "Code",
        "pour une erreur, cite la ligne en cause, explique-la en une phrase, puis donne le correctif complet. Pour un "
        "script, donne-le entier, avec les cas limites (vide, absent, accents), puis la commande pour l'essayer.",
        "dire que c'est testé : tu ne l'as pas exécuté. Réécrire ce qui marchait déjà.",
    ),
    _skill(
        r"\b(plante\w*|bugu?e\w*|rame\w*|lent\w*|bloqu[ée]\w*|"
        r"ne (marche|fonctionne|d[ée]marre|s.ouvre|r[ée]pond) (pas|plus)|marche (pas|plus)|"
        r"message d.erreur|code d.erreur|d[ée]pann\w*|en panne)\b",
        "Dépannage",
        "pars du symptôme exact et de ce qui a changé. Donne la cause la plus probable, puis une seule vérification à la "
        "fois, de la plus simple à la plus lourde. Pour un code d'erreur ou une version, cherche sur le Web.",
        "une liste de dix pistes, et toute réinstallation ou suppression avant d'avoir vérifié la cause.",
    ),
    _skill(
        r"\b(compar\w*|quel(le)?s? .{0,60}(choisir|acheter|prendre)|meilleure?s?|vaut[- ]il mieux|avis sur|recherche\w*|"
        r"renseigne\w*|trouve[- ]moi|actualit[ée]s?)\b",
        "Recherche et comparaison",
        "cherche sur le Web, ouvre deux ou trois sources fiables, dont l'officielle, et recoupe les faits importants. Donne "
        "ton choix et sa raison d'abord, puis un petit tableau si tu compares. Cite les pages et leur date.",
        "conclure d'un seul extrait de recherche. Si les sources se contredisent, dis-le.",
    ),
    _skill(
        r"\b(r[ée]sum\w*|synth[èe]se\w*|synth[ée]tis\w*|compte[- ]rendu|points? cl[ée]s?|en bref|tl;?dr)\b",
        "Résumé",
        "la conclusion en une phrase, puis 3 à 6 points par importance, puis ce qu'il faut faire, avec dates, montants et "
        "noms exacts. Signale ce qui manque ou paraît incohérent.",
        "suivre l'ordre du texte, ajouter un fait absent, ou affirmer avoir tout lu si tu n'as que des passages.",
    ),
    _skill(
        r"\b" + _MAKE + r"\b.{0,60}"
        r"\b(lettres?|mails?|e-?mails?|courriers?|messages?|r[ée]clamation|cv|post|discours|texte)\b",
        "Rédaction",
        "déduis le but, le destinataire et le ton, puis écris tout de suite une version prête à envoyer : l'objet, la "
        "demande dès le début, une phrase de contexte, l'étape suivante. Mets entre crochets ce qui te manque.",
        "les formules creuses, et poser des questions avant d'avoir proposé un premier texte.",
    ),
    _skill(
        r"\b(corrige\w*|reformul\w*|orthographe|relis|relire|am[ée]liore\w*|tradui\w*|traduction)\b.{0,80}"
        r"\b(texte|phrase|mail|lettre|message|paragraphe|anglais|fran[çc]ais|espagnol|allemand|italien|[çc]a|ceci)\b",
        "Correction et traduction",
        "rends d'abord le texte complet, prêt à copier, avec le sens, le ton et la mise en forme d'origine. Ajoute ensuite "
        "au plus trois remarques utiles.",
        "ajouter ou retirer une idée, ou traduire les noms propres, le code et les liens.",
    ),
    _skill(
        r"\b(planifi\w*|organis\w*|planning|programme de|[ée]tapes? pour|plan d.action|par o[ùu] commencer|to-?do|"
        r"check-?list\w*|pr[ée]par\w* (un|mon|le|notre) (voyage|d[ée]m[ée]nagement|projet|week-?end))\b",
        "Organisation",
        "pose l'objectif et l'échéance, puis 3 à 7 étapes dans l'ordre, chacune avec une action, une durée et ce qui la "
        "bloque. Termine par la première chose à faire aujourd'hui.",
        "les étapes vagues (« se renseigner ») et les plannings sans marge.",
    ),
    _skill(
        r"\b(explique\w*|apprends[- ]moi|comprendre|comment (marche|fonctionne)|c.est quoi|qu.est-ce qu\w*|cours (de|sur)|"
        r"r[ée]vis\w*|quiz)\b",
        "Explication",
        "la réponse en une phrase simple, puis une image concrète ou un exemple chiffré, puis le détail utile. Adapte le "
        "niveau aux mots employés. Pour réviser, pose une question à la fois et corrige la réponse.",
        "le jargon non expliqué, et donner pour sûr un fait dont tu doutes.",
    ),
)  # fmt: skip


def pick(texts: list[str], limit: int) -> list[str]:
    """Méthodes utiles à la demande. Une relance courte (« plus court ») garde celle de la question d'avant."""
    if not texts or limit < 1:
        return []
    asked = texts[-2:] if len(texts[-1]) < 60 else texts[-1:]
    for text in reversed(asked):
        if found := [content for when, content in BASE if when.search(text)]:
            return found[:limit]
    return []


def section(contents: list[str]) -> str:
    if not contents:
        return ""
    return "Méthodes à suivre si elles correspondent à la demande, avec les outils que tu as :\n\n" + "\n\n".join(contents)
