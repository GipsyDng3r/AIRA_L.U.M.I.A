"""Méthodes livrées avec Aira : elles n'accompagnent que les demandes qui les appellent."""

import pytest

from app.services import skills
from tests.test_local_first import pc, say  # noqa: F401


def titles(*texts):
    return [s.splitlines()[0] for s in skills.pick(list(texts), 2)]


@pytest.mark.parametrize("text, title", [
    ("Fais-moi un PowerPoint sur les abeilles", "Présentation"), ("Un tableau Excel de mes dépenses", "Tableur"),
    ("Écris un script python qui renomme mes photos", "Code"), ("Mon imprimante ne marche plus", "Dépannage"),
    ("Quelle imprimante 3D choisir ?", "Recherche et comparaison"), ("Résume ce texte", "Résumé"),
    ("Écris une lettre de réclamation à mon fournisseur", "Rédaction"), 
    ("Traduis cette phrase en anglais", "Correction et traduction"),
    ("Organise mon déménagement", "Organisation"), ("Explique-moi les trous noirs", "Explication"),
])  # fmt: skip
def test_the_right_method(text, title):
    assert title in titles(text)


@pytest.mark.parametrize("text", ["Bonjour", "Allume le salon", "Lance Spotify", "Il fait beau ?",
                                  "Imprime la jante en PETG"])
def test_nothing_extra_for_the_rest(text):
    assert not titles(text)


def test_short_follow_up_keeps_the_method_and_the_limit_holds():
    assert titles("Résume ce long texte", "plus court") == ["Résumé"]
    assert not skills.pick(["Résume ce texte"], 0)
    assert max(len(s) for _, s in skills.BASE) < 480  # environ 120 tokens, soit une demi-seconde de lecture


async def test_the_pc_reads_it_after_the_common_instructions(pc, alice, upstream):  # noqa: F811
    await say(alice, "Bonjour")
    await say(alice, "Mon imprimante ne marche plus")
    read = [b["messages"][0]["content"] for _, b in upstream.chats if b.get("messages")]
    asked = read[-1]
    assert "Dépannage\nÀ faire" in asked and not any("Dépannage" in r for r in read[:-1])
    assert asked.index("Méthodes à suivre") > asked.index("Internet : weather")
