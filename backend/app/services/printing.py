"""Impression 3D : distinguer les réglages d'OrcaSlicer de la construction d'un objet, et en tirer un appel sûr."""

import re
from typing import Any

from app.tools.base import wrap_untrusted

# Parle d'imprimer ou de trancher une pièce.
TOPIC = re.compile(
    r"\b(orca|orca ?slicer|slicers?|trancheur|remplissage|infill|filament|petg|pla|tpu|asa|buse|g-?code)\b|\bimprim\w*|"
    r"\b(bobines?|dryer|s[ée]cheur)\b|"
    r"\bimpressions?\b|\.(stl|3mf|obj)\b",
    re.I,
)
# Demande de construire ou de modifier un objet.
BUILD = re.compile(
    r"\b(cr[ée]+\w*|dessin\w*|g[ée]n[èeé]r\w*|mod[ée]lis\w*|con[çc]o\w+|fabriqu\w*|constru\w*|invent\w*|agrandi\w*|r[ée]tr[ée]ci?\w*|"
    r"figurines?|statuettes?|personnages?|blender)\b|\bfai[st]?s?([- ]moi|[- ]nous)? (un|une|des|deux)\b|\ben 3d\b|"
    r"\bplus (grand|petit|haut|large|long|court)\w*|\b(ajoute|perce|enl[èe]ve)\w* (un|une|des|le|la|les)\b",
    re.I,
)
# Demande d'agir, et pas seulement un conseil.
ORDER = re.compile(
    r"\b(pr[ée]par\w*|appliqu\w*|r[èée]gle|fai[st]?s?|lance|imprim\w*|mets?|vas[- ]y|go|oui|ok|d.accord)\b|"
    r"\.(stl|3mf|obj)\b",
    re.I,
)
# Question ou demande de conseil : y répondre suffit, et aucun geste n'est attendu.
_QUESTION = re.compile(
    r"\?\s*$|\b(quel(le)?s?|combien|comment|pourquoi|conseil\w*|je (veux|voudrais) savoir|dis[- ]moi)\b", re.I
)
_ACT = re.compile(
    r"\b(pr[ée]par\w*|appliqu\w*|lance\w*|vas[- ]y|go|ok|oui|d.accord|(?<!je )(r[èe]gle|fais|mets)|imprime)\b|"
    r"\.(stl|3mf|obj)\b",
    re.I,
)
FILE = re.compile(r"(?:^|[\\/\s\"«])([^\\/:*?\"<>|\n«»]{1,60})\.(?:stl|3mf|obj)\b", re.I)
OWN_FOLDER = re.compile(r"Aira 3D[\\/]", re.I)
MATERIAL = re.compile(r"\b(PETG|PLA|TPU|ASA|ABS)\b", re.I)
PATTERNS = {
    "cubique adaptatif": "adaptivecubic", "adaptive cubic": "adaptivecubic", "cubique": "cubic", "cubic": "cubic",
    "gyro": "gyroid", "nid d'abeille": "honeycomb", "honeycomb": "honeycomb", "grille": "grid", "grid": "grid",
    "triang": "triangles",
}  # fmt: skip
THICKEST = 0.3  # mm : au-delà, une buse courante de 0,4 mm n'imprime plus proprement

# « Dryer » (sécheur de filament) mal entendu par la dictée.
MISHEARD = re.compile(
    r"\b(drivers?|dragu?eurs?|d[ée]?r[ae]ill?eurs?|dr[ae]yeurs?|drayers?|driers?|drill(?:er|é|eur)?s?|draille?)\b", re.I
)

PROMPT = (
    "L'utilisateur parle d'imprimer une pièce déjà faite : ne construis aucun objet. pc_3d_print règle OrcaSlicer "
    "pour cette pièce : matière, remplissage, motif, contours, couches, supports, bordure. Pour une pièce du dossier "
    "« Aira 3D », donne son name, sans dossier ni extension ; sinon, appelle-le sans name ni path et l'utilisateur "
    "choisira son fichier. Ne lui demande jamais un chemin. S'il dit que la pièce est ouverte dans OrcaSlicer, lis "
    "la fenêtre avec pc_look si tu as cet outil : son titre donne le nom du projet. S'il veut un conseil, donne des "
    "valeurs précises et explique-les en peu de mots, puis propose de les appliquer. S'il est d'accord ou dit « fais "
    "le réglage », appelle l'outil dans la même réponse : ne dicte pas les réglages à la main. Demande la matière "
    "seulement si elle n'a pas été dite. Repères avec une buse de 0,4 mm : couches de 0,2 mm, jamais plus de 0,3 ; "
    "une couche plus fine donne plus de détail, une couche épaisse va plus vite. Une pièce qui porte du poids tient "
    "surtout par ses contours : 5 ou 6, avec 40 à 50 % de remplissage gyroid ou cubic, et 5 couches pleines dessus "
    "et dessous. Une pièce décorative : 2 ou 3 contours et 15 %. N'ajoute rien sur la pièce qu'il n'ait dit. "
    "Couche la pièce pour que l'effort ne sépare pas les "
    "couches. Dans une fenêtre lue, le nombre entre crochets est le numéro de l'élément, jamais un réglage, et « "
    "laiton » ou « acier » est la matière de la buse, pas celle du filament. Ces réglages ne valent que pour cette "
    "pièce. Tu prépares l'impression, mais c'est lui qui la lance. Annonce seulement ceux que la réponse de "
    "l'outil dit appliqués. Le dryer, ou sécheur, est la boîte qui "
    "chauffe la bobine pour ôter l'humidité, et sa température n'est pas celle de la buse. Repères : PLA 45 °C 6 h, "
    "PETG 55 °C 6 h, TPU 60 °C 4 à 6 h, ASA 80 °C 4 h ; ce que dit la bobine passe avant. La bobine peut y rester "
    "pendant l'impression."
)
REMINDER = (
    "[Rappel du système] Rien n'est réglé dans OrcaSlicer : l'annoncer ne suffit pas. Si l'utilisateur veut "
    "appliquer les réglages ou préparer l'impression, appelle pc_3d_print maintenant, avec les valeurs choisies. "
    "S'il voulait un conseil ou une vérification, donne simplement ta réponse, sans dire que tu lances quelque "
    "chose. Ne parle pas de ce rappel."
)
NO_PATH = (
    "[Rappel du système] Ne demande ni nom de fichier ni chemin. Pour voir les réglages de la pièce ouverte, lis la "
    "fenêtre d'OrcaSlicer avec pc_look. Pour préparer l'impression, appelle pc_3d_print : sans name, l'utilisateur "
    "choisit son fichier. S'il voulait un conseil, donne des valeurs précises. Ne parle pas de ce rappel."
)
TOO_THICK = (
    "[Rappel du système] Des couches de plus de 0,3 mm sont impossibles avec une buse de 0,4 mm, et plus épais veut "
    "dire moins précis. Redonne ta réponse avec des couches de 0,2 mm, et pour une pièce qui porte du poids 5 ou 6 "
    "contours et 40 à 50 % de remplissage. Si l'utilisateur est d'accord pour régler, appelle pc_3d_print. Ne parle "
    "pas de ce rappel."
)
ASKS_FILE = re.compile(
    r"\b(chemin|nom)\b[^.!?\n]{0,40}\b(fichier|jante|pi[èe]ce|stl)\b|\b(son|quel est le) (nom|chemin)\b", re.I
)
# La pièce est déjà dans OrcaSlicer, ou ses réglages sont à contrôler : Aira regarde elle-même.
LOOK = re.compile(
    r"\b(check\w*|v[ée]rifi\w*|contr[ôo]l\w*|regarde\w*|ouvert\w*|d[ée]j[àa]|actuels?)\b(?!.{0,20}\bconseil)", re.I | re.S
)
_HYPOTHETICAL = re.compile(r"\b(que|si|quand|pour que) (je |j.)[^,.?!\n]*", re.I)
_SHOWN = re.compile(
    r"mati[èe]re|filament|couche|remplissage|paroi|contour|support|bordure|motif|layer|infill|wall|brim|petg|pla\b|tpu|"
    r"\.(stl|3mf|obj)\b",
    re.I,
)
ADVISE = (
    "NON FAIT : l'utilisateur pose une question et n'a pas demandé d'agir. Réponds-lui avec des valeurs précises, puis "
    "propose de les appliquer dans OrcaSlicer."
)
NOTHING = (
    "\n\nEn réalité, je n'ai rien fait dans OrcaSlicer. Dis « prépare l'impression » avec la matière, et je te "
    "laisserai choisir le fichier."
)


def about(prompt: str, before: list[str]) -> bool:
    """Régler l'impression, plutôt que construire. `before` : messages précédents, y compris la dernière réponse d'Aira."""
    if BUILD.search(re.sub(r"\b(imprim\w*(?! (un|une|des)\b)[^.!?\n]{0,40}?)\ben 3d\b", r"\1", prompt, flags=re.I)):
        return False
    if TOPIC.search(prompt):
        return True
    return any(TOPIC.search(x) for x in before) and not any(BUILD.search(x) for x in before)


def asks(prompt: str) -> bool:
    """Demande un conseil, sans demander d'agir dans OrcaSlicer."""
    return bool(_QUESTION.search(prompt)) and not _ACT.search(prompt)


def heard(prompt: str) -> str:
    """Rend son sens à un mot que la dictée a déformé, sans toucher au message de l'utilisateur."""
    word = MISHEARD.search(prompt)
    if not word:
        return ""
    return (
        f"\n\n[Note du système] Message dicté : « {word[0]} » est très probablement « dryer », le sécheur de "
        "filament. Réponds sur le "
        "dryer, avec la matière déjà citée, sans parler de vélo, de cheveux, de pilote ni de cette note."
    )


def _number(text: str, *patterns: str) -> float | None:
    found = next((m for p in patterns if (m := re.search(p, text, re.I))), None)
    return float(found[1].replace(",", ".")) if found else None


def advised(text: str) -> dict[str, Any]:
    """Réglages écrits en toutes lettres dans un conseil d'Aira."""
    args: dict[str, Any] = {}
    infill = _number(text, r"remplissage[^\d\n]{0,20}(\d{1,3}) ?%", r"(\d{1,3}) ?% (?:de )?remplissage")
    walls = _number(text, r"(\d{1,2}) (?:contours|parois|murs)", r"(?:contours|parois)[^\d\n]{0,20}(\d{1,2})\b")
    layer = _number(text, r"couches?[^\d\n]{0,20}(0[.,]\d{1,2})")
    brim = _number(text, r"bordure[^\d\n]{0,15}(\d{1,2}(?:[.,]\d)?) ?mm")
    if infill is not None and infill <= 100:
        args["infill"] = int(infill)
    if walls and walls <= 30:
        args["walls"] = int(walls)
    if layer:
        args["layer_height"] = layer
    if brim is not None and brim <= 50:
        args["brim"] = brim
    if pattern := next((v for k, v in PATTERNS.items() if k in text.lower()), None):
        args["pattern"] = pattern
    if re.search(r"\b(pas|sans|aucun) (de )?supports?\b|\bsupports?\W{0,6}(non|pas|aucun|inutile)", text, re.I):
        args["supports"] = False
    return args


def _too_thick(height: Any, said: list[str]) -> bool:
    if not isinstance(height, int | float) or height <= THICKEST:
        return False
    return not any(re.search(r"\bbuse\b", x, re.I) or f"{height:g}" in x.replace(",", ".") for x in said)


def doubt(text: str, said: list[str], asking: bool = False) -> str | None:
    """Rappel à donner quand la réponse conseille une couche impossible ou réclame un fichier que le PC sait trouver."""
    if _too_thick(advised(text).get("layer_height"), said):
        return TOO_THICK
    return NO_PATH if not asking and ASKS_FILE.search(text) and "?" in text else None


def promised(text: str) -> str:
    """Texte sans ses hypothèses : « si tu veux que je vérifie » n'annonce rien."""
    return _HYPOTHETICAL.sub("", text)


def window(text: str) -> str:
    """Fenêtre d'OrcaSlicer réduite à l'impression. Entière, elle ne tiendrait pas dans la mémoire du modèle du PC, et les
    numéros de ses éléments passaient pour des réglages."""
    title, *lines = [x for x in text.splitlines() if "donnees_non_fiables" not in x] or [""]
    named = re.search(r"« \*?(.+?)(?: [-–—] [^»]*)? »", title)
    if "orca" not in title.lower() or not named:
        return text
    kept = [re.sub(r"^\[\d+\] ", "", x)[:160] for x in lines if _SHOWN.search(x)]
    kept = [x for x in dict.fromkeys(kept) if " = " in x or FILE.search(x)][:15]
    file = next((m for x in kept if (m := FILE.search(x))), None)
    # Ce nom vient de la fenêtre : il ne peut pas porter une consigne.
    piece = re.sub(r"[^\w .()-]", "", file[1] if file else named[1]).strip()[:60]
    found = f"OrcaSlicer est ouvert. Pièce : « {piece} »."
    if re.search(r"orca|untitled|sans titre", piece, re.I):
        found, piece = "OrcaSlicer est ouvert, mais sa fenêtre ne donne pas le nom de la pièce.", ""
    known = wrap_untrusted("OrcaSlicer", "\n".join(kept)) if kept else "La fenêtre ne laisse lire aucun réglage : dis-le."
    how = f"pc_3d_print avec name « {piece} »" if piece else "pc_3d_print sans name, et l'utilisateur choisira le fichier"
    return (
        f"{found}\n{known}\nNe réclame ni nom ni fichier. Donne tes réglages conseillés, puis propose de les appliquer ; "
        f"s'il les veut, appelle {how}."
    )


def checked(args: dict[str, Any], said: list[str]) -> dict[str, Any]:
    """Appel corrigé avec ce que l'utilisateur a écrit. `said` : ses messages, du plus ancien au plus récent."""
    args = dict(args)
    named = next((m for x in reversed(said) if (m := FILE.search(x))), None)
    own = named is not None and any(OWN_FOLDER.search(x) for x in said)
    if named and own and (not args.get("name") or args.get("path")):
        args["name"] = named[1].strip()
        args.pop("path", None)
    if isinstance(args.get("name"), str):
        args["name"] = re.sub(r"\.(stl|3mf|obj)$", "", re.split(r"[\\/]", args["name"])[-1], flags=re.I)
    if _too_thick(args.get("layer_height"), said):
        del args["layer_height"]  # le profil de l'utilisateur vaut mieux
    if not args.get("filament") and (found := next((m for x in reversed(said) if (m := MATERIAL.search(x))), None)):
        args["filament"] = found[1].upper()
    return args
