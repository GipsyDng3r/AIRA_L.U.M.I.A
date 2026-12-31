"""Aira apprend de ses erreurs : elle propose, attend un « oui », enregistre, puis s'en ressert."""

import json

import pytest

from app.services import learn
from tests.conftest import event
from tests.test_local_first import DEVICE, PC, fail, pc, routing  # noqa: F401
from tests.upstream import Reply

ASK = "Check les réglages dans OrcaSlicer pour l'impression de ma jante en PETG"
SKILL = {
    "titre": "Régler une impression dans OrcaSlicer",
    "quand": "l'utilisateur demande de vérifier les réglages d'une pièce déjà ouverte dans OrcaSlicer",
    "mots": ["orca", "réglages", "impression", "petg", "slicer"],
    "faire": r"Lis la fenêtre avec pc_look. Exemple : C:\Users\bob\Documents\Aira 3D\jante.stl.",
    "eviter": "Ne réclame pas le chemin du fichier.",
    "remplace": None,
}


def said(events):
    return "".join(d["text"] for e, d in events if e == "delta")


async def skills(alice):
    return (await alice.get("/api/v1/memories", params={"category": "competences"})).json()["items"]


async def complain(alice, **values):
    c = await alice.conversation(**values)
    await alice.say(c["id"], ASK)
    return c, said(await alice.say(c["id"], "Non, ta réponse ne va pas, la pièce est déjà dans orca"))


async def teach(alice, upstream, answer="oui", **changes):
    c, _ = await complain(alice)
    upstream.queue(json.dumps(SKILL | changes))
    return c, await alice.say(c["id"], answer)


@pytest.mark.parametrize("text", [
    "ta réponse ne va pas", "Non, c'est pas ça", "tu t'es trompée", "tu n'as pas compris",
    "attention la jante est deja dans orca, on imprime que celle ci", "je l'ai ouvert dans orca deja",
])  # fmt: skip
def test_what_counts_as_a_complaint(text):
    assert learn.complaint(text)


@pytest.mark.parametrize("text", ["non", "ça ne va pas trop aujourd'hui", "c'est faux ?", "j'ai déjà mangé", "Il fait beau"])
def test_what_does_not(text):
    assert not learn.complaint(text)


def test_teaching_is_about_her():
    assert learn.teaching("Apprends à régler OrcaSlicer") and learn.teaching("crée un skill pour ça")
    for text in ("Apprends-moi à cuisiner", "j'apprends à nager", "Fais-moi un CV"):
        assert not learn.teaching(text)


async def test_nothing_leaves_and_nothing_is_kept_before_the_yes(pc, alice, upstream):  # noqa: F811
    c, text = await complain(alice)
    assert "J'enverrais cette conversation à 1minAI" in text
    await alice.say(c["id"], "non")
    assert {h for h, _ in upstream.chats} == {PC} and not await skills(alice)
    # Refusée, la proposition n'est pas répétée aussitôt.
    assert "j'apprenne" not in said(await alice.say(c["id"], "c'est pas ça"))


async def test_a_yes_writes_the_skill_with_the_named_service(pc, alice, upstream):  # noqa: F811
    c, events = await teach(alice, upstream)
    host, body = upstream.chats[-1]
    assert host != PC and "jante en PETG" in str(body) and "j'apprenne" not in str(body)
    assert routing(events)["provider"] == "onemin" and "Régler une impression" in said(events)
    (kept,) = await skills(alice)
    assert "bob" not in kept["content"] and "(fichier)" in kept["content"]

    fresh = await alice.conversation()
    await alice.say(fresh["id"], "Quels réglages d'impression dans Orca pour ce support ?")
    system = upstream.chats[-1][1]["messages"][0]["content"]
    assert "Lis la fenêtre avec pc_look" in system and "Mots-clés" not in system
    await alice.say(fresh["id"], "Raconte une histoire de dragon")
    await alice.say((await alice.conversation())["id"], "Raconte une histoire de dragon")
    assert "Lis la fenêtre" not in upstream.chats[-1][1]["messages"][0]["content"]


async def test_the_pc_can_write_it(pc, alice, upstream):  # noqa: F811
    await teach(alice, upstream, "oui, sur mon PC")
    assert {h for h, _ in upstream.chats} == {PC} and len(await skills(alice)) == 1


async def test_forget_then_fix(pc, alice, upstream):  # noqa: F811
    c, _ = await teach(alice, upstream)
    assert "oublié" in said(await alice.say(c["id"], "oublie ça")) and not await skills(alice)

    await teach(alice, upstream)
    c, events = await teach(alice, upstream, faire="Appelle pc_3d_print.", remplace=1)
    assert "corrigé" in said(events)
    (kept,) = await skills(alice)
    assert "pc_3d_print" in kept["content"]
    await alice.say(c["id"], "oublie ça")
    assert "pc_look" in (await skills(alice))[0]["content"]


async def test_no_lesson_or_a_failure_keeps_nothing(pc, alice, upstream):  # noqa: F811
    c, events = await teach(alice, upstream, titre="")
    assert "rien enregistré" in said(events) and not await skills(alice)
    c, _ = await complain(alice)
    upstream.queue(*[Reply(status=500)] * 8)
    assert "rien pu apprendre" in said(await alice.say(c["id"], "oui")) and not await skills(alice)


async def test_direct_request_and_online_success(pc, alice, upstream):  # noqa: F811
    c = await alice.conversation()
    events = await alice.say(c["id"], "Apprends à régler OrcaSlicer pour mes impressions")
    assert "j'apprenne" in said(events) and not upstream.chats
    c, _, _ = await fail(alice, upstream)
    assert "j'apprenne" in said(await alice.say(c["id"], "oui", device=DEVICE))


async def test_a_local_conversation_stays_local(pc, alice, upstream):  # noqa: F811
    c, text = await complain(alice, privacy_mode="local")
    assert "Rien ne part en ligne" in text and "1minAI" not in text
    upstream.queue(json.dumps(SKILL))
    await alice.say(c["id"], "oui")
    assert {h for h, _ in upstream.chats} == {PC} and (await skills(alice))[0]["local_only"]


async def test_pc_and_mail_data(pc, alice, upstream, monkeypatch):  # noqa: F811
    async def yes(db, conversation_id):
        return True, frozenset()

    monkeypatch.setattr("app.services.llm.conversation_pc", yes)
    c, text = await complain(alice)
    assert "avec des données de ton PC" in text
    upstream.queue(json.dumps(SKILL))
    assert routing(await alice.say(c["id"], "oui"))["provider"] == "onemin"

    async def mail(db, conversation_id):
        return True

    monkeypatch.setattr("app.services.llm.conversation_mail", mail)
    c = await alice.conversation()
    assert "j'apprenne" not in said(await alice.say(c["id"], "Apprends à trier ça"))
    assert event(await alice.say(c["id"], "oui"), "done") is None or len(await skills(alice)) == 1
