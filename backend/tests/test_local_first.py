"""Aira 2.0 : le modèle du PC répond d'abord, puis 1minAI, puis OpenRouter."""

import pytest
from pydantic import SecretStr

from app.database.session import session_maker
from app.providers import ollama
from app.providers.base import ChatMessage, ChatRequest, ToolDefinition
from app.providers.ollama import OllamaProvider
from app.router.registry import refresh_registry
from app.services import chat, short
from tests.conftest import event
from tests.test_home import house  # noqa: F401
from tests.upstream import LOCAL, PNG, Reply

PC = "127.0.0.1"
HARD = "Démontre ce théorème étape par étape, de façon rigoureuse et détaillée."
DEVICE = {"folders": ["Documents"], "features": []}


@pytest.fixture
async def pc(upstream, settings):
    upstream.local = LOCAL
    settings(onemin_api_key=SecretStr("cle"), local_first=True)
    async with session_maker()() as db:
        return await refresh_registry(db)


def routing(events):
    return event(events, "done")["meta"]["routing"]


async def say(alice, text, **extra):
    c = await alice.conversation()
    return await alice.say(c["id"], text, **extra)


async def test_reachable_pc_answers_everything(pc, alice, upstream):
    reply = routing(await say(alice, "Bonjour"))
    assert reply["is_local"] and "Ton PC répond en premier" in " ".join(reply["reasons"])
    # Même une demande difficile : le service en ligne ne sert que sur demande.
    assert routing(await say(alice, HARD))["is_local"]
    await say(alice, "Fais-moi un cube percé en 3D pour l'imprimer", device=DEVICE)
    assert {h for h, _ in upstream.chats} == {PC}


async def test_online_on_request(pc, alice, upstream):
    assert routing(await say(alice, "Avec OpenRouter, dis bonjour", from_pc=True))["provider"] == "openrouter"
    assert routing(await say(alice, "Demande à 1min.ai de dire bonjour", from_pc=True))["provider"] == "onemin"
    assert not routing(await say(alice, "Réponds en ligne : bonjour"))["is_local"]
    assert chat.online_service("cherche en ligne le prix d'une lampe") == ""


def error_of(events):
    return event(events, "error")


async def test_the_relay_is_automatic_and_never_pays_openrouter(pc, alice, upstream):
    await say(alice, "Bonjour")
    c = await alice.conversation()
    upstream.down = {PC}
    for _ in range(2):  # coupé pendant la réponse, puis connu comme éteint
        assert routing(await alice.say(c["id"], "Bonjour", from_pc=True))["provider"] == "onemin"
    # Plus de crédits 1minAI : un modèle gratuit d'OpenRouter prend la suite.
    upstream.queue(Reply(status=429, body='{"error": {"code": "insufficient_quota"}}'), "Relais.")
    assert routing(await alice.say(c["id"], "Encore", from_pc=True))["model"] == "openrouter:gratuit/modele:free"
    # Il échoue aussi : un modèle payant demande un accord, et le dit.
    upstream.queue(*[Reply(status=500)] * 3)
    error = error_of(await alice.say(c["id"], "Et là ?", from_pc=True))
    assert error["code"] == "accord_en_ligne" and "OpenRouter (modèle payant)" in error["message"]
    assert all(b["model"].endswith("free") for h, b in upstream.chats if h == "openrouter.ai")
    done = routing(await alice.say(c["id"], "Et là ?", from_pc=True, retry=True, online="openrouter"))
    assert done["provider"] == "openrouter" and not done["model"].endswith("free")


async def test_a_missing_function_moves_on_to_the_next_service(pc, alice, upstream):
    """1minAI ne lit pas les images : le service suivant est proposé, avec un accord puisqu'une image partirait."""
    picture = (await alice.post("/api/v1/documents", content=PNG, headers={"X-File-Name": "a.png"})).json()
    c = await alice.conversation()
    error = error_of(await alice.say(c["id"], "Que vois-tu ?", document_ids=[picture["id"]]))
    assert error["details"]["online"] == "openrouter" and "tes documents" in error["message"] and not upstream.chats
    # Une fois l'image dans la conversation, la suite ne part pas seule non plus.
    upstream.down = {PC}
    assert error_of(await alice.say(c["id"], "Et maintenant ?"))["code"] == "accord_en_ligne"


async def test_an_accepted_service_without_credits_names_the_next(pc, alice, upstream):
    c = await alice.conversation()
    note = b"Le code du portail est secret-portail."
    doc = (await alice.post("/api/v1/documents", content=note, headers={"X-File-Name": "note.txt"})).json()
    upstream.down = {PC}
    await alice.say(c["id"], "Résume ce document", document_ids=[doc["id"]])
    upstream.queue(Reply(status=429, body='{"error": {"code": "insufficient_quota"}}'))
    error = error_of(await alice.say(c["id"], "Résume ce document", retry=True, online="onemin"))
    assert "1minAI n'a pas pu répondre" in error["message"] and error["details"]["online"] == "openrouter"
    assert {h for h, _ in upstream.chats} == {"api.1min.ai"}


async def test_the_house_needs_a_yes(pc, house, alice, upstream):  # noqa: F811
    upstream.down = {PC}
    error = error_of(await say(alice, "Allume la lumière du salon"))
    assert error["code"] == "accord_en_ligne" and "la maison" in error["message"] and not upstream.chats


async def test_words_alone_do_not_accept_a_paid_model(pc, alice, upstream):
    assert routing(await say(alice, "Avec OpenRouter, dis bonjour"))["model"].endswith(":free")


async def test_document_and_memories_need_a_yes(pc, alice, upstream):
    await alice.post("/api/v1/memories", json={"content": "Mon chat s'appelle Moka", "category": "personnelle"})
    c = await alice.conversation()
    await alice.say(c["id"], "Comment s'appelle mon chat ?")
    assert "Moka" in str(upstream.chats[-1][1])
    upstream.down = {PC}
    events = await alice.say(c["id"], "Comment s'appelle mon chat ?")
    host, body = upstream.chats[-1]
    assert host != PC and "Moka" not in str(body)
    assert event(events, "done")["meta"]["memories"] == []
    note = b"Le code du portail est secret-portail."
    doc = (await alice.post("/api/v1/documents", content=note, headers={"X-File-Name": "note.txt"})).json()
    upstream.requests.clear()
    error = event(await alice.say(c["id"], "Résume ce document", document_ids=[doc["id"]]), "error")
    assert error["code"] == "accord_en_ligne" and "documents" in error["message"] and not upstream.chats
    await alice.say(c["id"], "Résume ce document", retry=True, online="onemin")
    assert "secret-portail" in str(upstream.chats[-1][1])


async def test_switch_gives_the_pc_a_rest(pc, alice):
    assert (await alice.get("/api/v1/me")).json()["settings"]["prefer_local"] is True
    await alice.patch("/api/v1/me", json={"prefer_local": False})
    assert routing(await say(alice, "Bonjour"))["provider"] == "onemin"


async def test_pc_off_then_on(pc, alice, upstream, monkeypatch):
    upstream.down = {PC}
    assert routing(await say(alice, "Bonjour"))["provider"] == "onemin"
    async with session_maker()() as db:  # le registre l'a vu éteint
        await refresh_registry(db)
    upstream.down = set()
    monkeypatch.setattr(ollama, "_seen", {})
    assert routing(await say(alice, "Bonjour"))["is_local"]


async def test_pc_switched_off_during_the_answer(pc, alice, upstream):
    await say(alice, "Bonjour")  # le PC est tenu pour allumé
    upstream.down = {PC}
    events = await say(alice, "Bonjour")
    assert event(events, "escalation") and routing(events)["provider"] == "onemin"
    upstream.requests.clear()
    await say(alice, "Bonjour")
    assert not [r for r in upstream.requests if r[1] == "/api/chat"]


async def test_public_address_is_never_used_first(pc, alice, monkeypatch):
    monkeypatch.setattr("app.services.llm.ollama_is_private", lambda: False)
    assert not routing(await say(alice, "Bonjour"))["is_local"]


async def test_announced_action_is_asked_again_then_denied(pc, alice, upstream):
    upstream.queue(*["Je lance Spotify pour toi !"] * 3)
    events = await say(alice, "Ouvre Spotify", device=DEVICE)
    assert [h for h, _ in upstream.chats] == [PC, PC, "api.1min.ai"]
    shown = event(events, "done")["meta"]
    assert shown["routing"]["provider"] == "onemin" and "second" not in shown
    assert chat.NOTHING_DONE in "".join(d["text"] for e, d in events if e == "delta")


async def test_pc_data_waits_for_the_pc(pc, alice, upstream, monkeypatch):
    async def known(db, conversation_id):
        return True, frozenset()

    monkeypatch.setattr("app.services.llm.conversation_pc", known)
    assert routing(await say(alice, "Bonjour"))["is_local"]
    upstream.down = {PC}
    monkeypatch.setattr(ollama, "_seen", {})
    upstream.requests.clear()
    assert event(await say(alice, "Bonjour"), "error")["code"] == "accord_en_ligne"
    assert not upstream.chats
    assert routing(await say(alice, "Bonjour", online="openrouter"))["provider"] == "openrouter"


async def test_instructions_come_before_what_changes(pc, alice, upstream):
    c = await alice.conversation(context="Réponds en vers.")
    await alice.say(c["id"], "Quelle est la capitale de la France ?")
    system = upstream.chats[-1][1]["messages"][0]["content"]
    assert system.index(short.WEB) < system.index("Réponds en vers.")


def test_context_is_kept_while_the_model_is_loaded():
    provider = OllamaProvider("http://127.0.0.1:11434", None, None)  # type: ignore[arg-type]

    def body(chars, effort=None, tools=()):
        return provider.payload(ChatRequest("m", [ChatMessage("user", "a" * chars)], list(tools), 1500, effort=effort))

    assert body(100)["options"]["num_ctx"] == 8192 and "think" not in body(100)
    # Consignes et outils mesurés le 30 décembre 2026 : ils tiennent dans le plus petit contexte.
    tool = ToolDefinition("t", "d" * 7600, {})
    assert body(11_400, "none", [tool])["options"]["num_ctx"] == 8192
    assert body(11_400, "none", [tool])["think"] is False
    assert body(30_000)["options"]["num_ctx"] == 16384
    assert body(100)["options"]["num_ctx"] == 16384


async def test_no_reply_from_ollama_is_an_error(pc, alice, upstream):
    upstream.queue(Reply(status=500), "Relais.")
    events = await say(alice, "Bonjour")
    assert not routing(events)["is_local"]


SONIC = "génère un modèle 3D de Sonic"


async def fail(alice, upstream, prompt=SONIC, **extra):
    """Le modèle du PC annonce l'objet deux fois sans le construire. Un document joint impose de demander un accord."""
    c = await alice.conversation()
    if "document_ids" not in extra:
        sheet = (await alice.post("/api/v1/documents", content=b"Notes.", headers={"X-File-Name": "n.txt"})).json()
        extra["document_ids"] = [sheet["id"]]
    upstream.queue("Je vais créer un petit Sonic.", "Je vais construire un petit Sonic.")
    events = await alice.say(c["id"], prompt, device=DEVICE, **extra)
    return c, "".join(d["text"] for e, d in events if e == "delta"), event(events, "done")["meta"]


async def test_a_failure_offers_a_named_service_and_waits(pc, alice, upstream):
    c, text, meta = await fail(alice, upstream)
    assert "Veux-tu que j'essaie avec 1minAI ?" in text and meta["second"]["id"] == "onemin"
    assert {h for h, _ in upstream.chats} == {PC}
    upstream.requests.clear()
    assert routing(await alice.say(c["id"], "oui", device=DEVICE))["provider"] == "onemin"
    sent = upstream.chats[-1][1]["messages"]
    assert sent[-1]["content"] == SONIC and "petit Sonic" not in str(sent)
    # La suite revient sur le PC et garde la vraie question. Le « oui » suivant porte sur la leçon (test_learn.py).
    assert routing(await alice.say(c["id"], "non merci", device=DEVICE))["is_local"]
    assert SONIC in str(upstream.chats[-1][1]["messages"])


async def test_without_a_yes_the_offer_sends_nothing(pc, alice, upstream):
    for answer in ("non", "Quelle est la capitale de la France ?"):
        c, _, _ = await fail(alice, upstream)
        assert routing(await alice.say(c["id"], answer, device=DEVICE))["is_local"]
    assert {h for h, _ in upstream.chats} == {PC}


async def test_a_yes_can_name_another_service_and_be_retried(pc, alice, upstream):
    c, _, _ = await fail(alice, upstream)
    assert routing(await alice.say(c["id"], "Oui, avec OpenRouter", device=DEVICE))["provider"] == "openrouter"
    assert routing(await alice.say(c["id"], "x", device=DEVICE, retry=True))["provider"] == "openrouter"


async def test_the_offer_says_which_data_would_leave(pc, alice, upstream):
    await alice.post("/api/v1/memories", json={"content": "Sonic en 3D est mon modèle préféré", "category": "personnelle"})
    c, text, meta = await fail(alice, upstream)
    assert meta["second"]["memories"] and "tes souvenirs utiles" in text
    await alice.say(c["id"], "oui", device=DEVICE)
    assert "préféré" in str(upstream.chats[-1][1])


async def test_a_local_conversation_gets_no_offer(pc, alice, upstream):
    c = await alice.conversation(privacy_mode="local")
    upstream.queue("Je vais créer un petit Sonic.", "Je vais construire un petit Sonic.")
    events = await alice.say(c["id"], SONIC, device=DEVICE)
    assert "second" not in event(events, "done")["meta"]


async def test_an_image_without_its_key_names_the_service(pc, alice, upstream, settings):
    settings(openrouter_api_key=None)
    c = await alice.conversation()
    upstream.queue(Reply("Et voici ton mouton !", tools=[("image_create", {"prompt": "a sheep", "title": "mouton"})]))
    await alice.say(c["id"], "dessine un mouton")
    last = (await alice.get(f"/api/v1/conversations/{c['id']}")).json()["messages"][-1]["content"]
    assert "voici" not in last and "OpenRouter" in last and "« Modèles IA »" in last


def test_the_context_follows_the_real_token_count():
    """Une estimation trop haute agrandirait le contexte, et le modèle déborderait de la carte graphique."""
    from app.providers import ollama
    from app.providers.base import ChatMessage, ChatRequest

    pc = ollama.OllamaProvider("http://127.0.0.1:11434", None, None)  # type: ignore[arg-type]
    ask = ChatRequest("mesure:9b", [ChatMessage("user", "a" * 23_800)], [], 700)
    try:
        assert pc.payload(ask)["options"]["num_ctx"] == 16384
        ollama._loaded.pop("mesure:9b")
        pc._learn(ask, {"options": {"num_ctx": 16384}}, {"prompt_eval_count": 6800})
        assert pc.payload(ask)["options"]["num_ctx"] == 8192
    finally:
        ollama._loaded.pop("mesure:9b", None)
        ollama._density.pop("mesure:9b", None)


def test_a_misheard_word_keeps_the_subject():
    from app.services import printing

    said = ["Quels réglages pour du TPU ?", "Buse à 225 °C, et doucement."]
    for word in ("driver", "dragueur", "drailleur", "dérailleur"):
        prompt = f"C'était le {word}, je veux savoir combien le mettre"
        assert printing.about(prompt, said) and "dryer" in printing.heard(prompt)
    assert not printing.heard("Combien je mets le dryer pour du TPU ?")
    assert not printing.heard("Combien de contours pour une pièce qui porte du poids ?")
    assert not printing.about("Mets à jour le driver de ma carte graphique", ["Bonjour", "Salut !"])
