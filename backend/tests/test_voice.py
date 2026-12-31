"""Voix Sabrina : toujours la version gratuite, et jamais un texte qui doit rester à la maison."""

import httpx
import pytest

from app.database.session import session_maker
from app.models import Message
from tests.test_home import house  # noqa: F401


def spoken(upstream):
    return [b for _, p, b in upstream.requests if p == "/api/v1/audio/speech"]


async def test_only_the_free_voice_is_used(alice, anonymous, upstream):
    assert "voice" in (await alice.get("/health")).json()["features"]
    r = await alice.post("/api/v1/voice", json={"text": "Coucou !"})
    assert r.status_code == 200 and r.content == b"\x01\x00" * 8 and r.headers["x-sample-rate"] == "44100"
    upstream.voices.append(httpx.Response(429, json={}))
    r = await alice.post("/api/v1/voice", json={"text": "Encore !"})
    assert r.status_code == 429 and r.json()["error"]["code"] == "voix_limite"
    upstream.voices.append(httpx.Response(500, json={}))
    assert (await alice.post("/api/v1/voice", json={"text": "Et là ?"})).json()["error"]["code"] == "voix_indisponible"
    assert len(spoken(upstream)) == 3
    assert spoken(upstream)[0] == {
        "model": "heygen/heygen-voice-1-turbo:free", "voice": "sabrina", "input": "Coucou !", "response_format": "pcm",
    }  # fmt: skip
    assert {b["model"] for b in spoken(upstream)} == {"heygen/heygen-voice-1-turbo:free"}
    assert (await anonymous.post("/api/v1/voice", json={"text": "Coucou"})).status_code == 401


async def test_a_missing_or_refused_key_is_named(alice, upstream, settings):
    upstream.voices.append(httpx.Response(401, json={}))
    refused = (await alice.post("/api/v1/voice", json={"text": "Coucou"})).json()["error"]
    settings(openrouter_api_key="")
    missing = (await alice.post("/api/v1/voice", json={"text": "Coucou"})).json()["error"]
    assert refused["code"] == missing["code"] == "voix_sans_cle"
    assert "refuse la clé" in refused["message"] and "manque la clé OpenRouter" in missing["message"]
    assert "Modèles IA" in missing["message"] and len(spoken(upstream)) == 1


@pytest.mark.parametrize(
    ("meta", "allowed"),
    [
        ({}, True), ({"mail_data": True}, False), ({"pc_data": True}, False),
        ({"pc_data": True, "pc_allowed": ["openrouter"]}, True),
        ({"mail_data": True, "pc_data": True, "pc_allowed": ["openrouter"]}, False),
    ],
)  # fmt: skip
async def test_private_content_never_leaves(alice, bob, upstream, meta, allowed):
    c = await alice.conversation()
    async with session_maker()() as db:
        db.add(Message(conversation_id=c["id"], role="assistant", content="x", meta=meta))
        await db.commit()
    said = {"text": "Coucou", "conversation_id": c["id"]}
    r = await alice.post("/api/v1/voice", json=said)
    assert (r.status_code == 200) is allowed and bool(spoken(upstream)) is allowed
    assert allowed or r.json()["error"]["code"] == "confidentialite"
    assert (await bob.post("/api/v1/voice", json=said)).status_code == 404


async def test_a_local_conversation_stays_silent_online(alice, upstream):
    c = await alice.conversation(privacy_mode="local")
    r = await alice.post("/api/v1/voice", json={"text": "Coucou", "conversation_id": c["id"]})
    assert r.json()["error"]["code"] == "confidentialite" and not spoken(upstream)


async def test_the_state_of_the_house_is_marked_before_it_is_read(registry, alice, upstream, house):  # noqa: F811
    from tests.test_home import test_an_order_is_announced_done_and_confirmed as order

    seen = []
    say = alice.say

    async def spy(*args, **extra):
        events = await say(*args, **extra)
        seen.append([name for name, _ in events])
        return events

    alice.say = spy
    await order(registry, alice, upstream, house)
    assert all(names.index("private") < names.index("delta") for names in seen)
