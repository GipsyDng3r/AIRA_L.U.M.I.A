"""Un message sans rapport avec la conversation en ouvre une autre, si l'application sait suivre."""

import pytest

from app.services.chat import subject_changed
from tests.conftest import event
from tests.upstream import Reply

CAMERA = ["allume la caméra du bureau", "cam bureau"]


@pytest.mark.parametrize("text", ["dessine un cube en 3d", "mets de la musique", "ouvre Discord", "ai-je des mails ?"])
def test_an_unrelated_request_changes_the_subject(text):
    assert subject_changed(text, CAMERA)


@pytest.mark.parametrize("text", [
    "uniquement Home Cinéma (Salon)", "oui", "Cam - Bureau HD Stream", "enlève le mode confidentiel", "et la musique ?",
    "refais-le en 3d", "raconte-moi une blague", "allume la lampe", "imprime ça en 3d",
])  # fmt: skip
def test_a_follow_up_stays(text):
    assert not subject_changed(text, CAMERA)


def test_nothing_known_nothing_changes():
    assert not subject_changed("mets de la musique", [])
    assert not subject_changed("allume la lampe", ["une recette de gâteau ?"])


async def test_the_reply_goes_to_its_own_conversation(registry, alice, upstream):
    assert "topics" in (await alice.get("/health")).json()["features"]
    c = await alice.conversation()
    await alice.say(c["id"], "allume la caméra du bureau")
    old = event(await alice.say(c["id"], "dessine un cube en 3d"), "message")
    assert old["conversation_id"] == c["id"]  # une application qui ne sait pas suivre reste où elle est
    upstream.queue(Reply("Il pleuvra."))
    moved = event(await alice.say(c["id"], "quel temps fait-il ?", follow_topic=True), "message")
    assert moved["conversation_id"] != c["id"] and moved["title"] == "quel temps fait-il ?"
    assert "cube" not in str(upstream.chats[-1][1]["messages"])
    fresh = (await alice.get(f"/api/v1/conversations/{moved['conversation_id']}")).json()
    assert [m["content"] for m in fresh["messages"]] == ["quel temps fait-il ?", "Il pleuvra."]
    assert fresh["privacy_mode"] == c["privacy_mode"]
    assert len((await alice.get(f"/api/v1/conversations/{c['id']}")).json()["messages"]) == 4
