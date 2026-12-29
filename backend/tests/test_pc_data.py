"""Données du PC : rien ne part hors d'un fournisseur européen vérifié sans un accord nommé."""

import uuid
from dataclasses import replace

import pytest
from pydantic import SecretStr
from sqlalchemy import select

from app.core.errors import NoModelAvailable, OriaError, PrivacyViolation
from app.database.session import session_maker
from app.memory.service import extract_memories
from app.models import Message, Mission, User
from app.privacy.policy import enforce_pc
from app.providers import credit
from app.providers.base import ChatMessage, ModelInfo
from app.router.classifier import classify
from app.router.registry import refresh_registry
from app.services import images, llm, web
from app.tools.base import ToolContext, static_denial
from app.tools.builtin import BUILTIN
from tests.conftest import event
from tests.test_registry_providers import entries
from tests.upstream import Reply, mistral, model

EUROPE, SMALL = "api.eu.mistral.ai", "mistral-small-2603"
ASK = [ChatMessage("user", "Quel est ce réglage ?")]


@pytest.fixture
async def europe(upstream, settings):
    """Mistral sert deux modèles en Europe ; celui en avant-première s'entraîne sur les échanges."""
    both = [mistral(SMALL, vision=True), mistral("mistral-5-nano", vision=True)]
    upstream.mistral, upstream.mistral_eu = both, both
    upstream.catalog.append(model("mistralai/mistral-small-2603", 0.00000015, 0.0000006, 40, vision=True))
    settings(mistral_api_key=SecretStr("cle"), onemin_api_key=SecretStr("cle"))
    async with session_maker()() as db:
        return await refresh_registry(db)


@pytest.fixture
async def ctx(alice):
    async with session_maker()() as db:
        user = (await db.execute(select(User))).scalars().first()
    return llm.CallContext(user.id, pc_data=True, prefer_fast=True)


async def confirm(alice, value="mistral"):
    assert (await alice.patch("/api/v1/me", json={"pc_provider": value})).status_code == 200


def analysis(vision=True):
    a = classify("Quel est ce réglage ?", image_count=1 if vision else 0)
    a.needs_tools = True
    return a


async def ask(ctx):
    return await llm.complete(ctx, ASK, analysis())


async def test_only_checked_models_served_in_europe_qualify(europe):
    found = await entries()
    assert "europe" in found[f"mistral:{SMALL}"].capabilities
    assert "europe" not in found["mistral:mistral-5-nano"].capabilities


async def test_without_a_confirmed_provider_nothing_leaves(europe, ctx, upstream):
    assert await llm.compliant(ctx, analysis()) is None
    before = len(upstream.chats)
    with pytest.raises(NoModelAvailable) as refused:
        await ask(ctx)
    assert refused.value.code == "aucun_fournisseur_europeen" and len(upstream.chats) == before


async def test_a_confirmed_provider_answers_from_europe(europe, ctx, upstream, alice):
    await confirm(alice)
    found = await llm.compliant(ctx, analysis())
    assert found and found.model_id == SMALL
    result = await ask(ctx)
    host, body = upstream.chats[-1]
    assert (host, body["model"]) == (EUROPE, SMALL)
    listed = (await entries())[f"mistral:{SMALL}"].input_price
    assert result.decision.model.input_price == listed * llm.EUROPE_SURCHARGE


@pytest.mark.parametrize("status", [500, 402, 401, 429])
async def test_a_failure_never_falls_back_elsewhere(europe, ctx, upstream, alice, monkeypatch, status):
    monkeypatch.setattr("app.providers.openai_compatible.MistralProvider.PAUSE", 0)
    await confirm(alice)
    upstream.default = Reply(status=status)
    with pytest.raises(OriaError):
        await ask(ctx)
    assert {h for h, _ in upstream.chats} == {EUROPE}


async def test_no_credit_means_asking(europe, ctx, alice):
    await confirm(alice)
    credit.refused("mistral")
    assert await llm.compliant(ctx, analysis()) is None
    provider, name = await llm.provider_for(ctx, analysis())
    assert provider != "mistral" and name == llm.PROVIDER_NAMES[provider]


async def test_an_agreement_covers_the_named_provider_only(europe, ctx, upstream):
    upstream.default = Reply(status=500)
    with pytest.raises(OriaError):
        await ask(replace(ctx, pc_allowed=frozenset({"openrouter"})))
    assert {h for h, _ in upstream.chats} == {"openrouter.ai"}


async def test_an_imposed_model_is_not_an_agreement(europe, ctx, upstream, alice):
    await confirm(alice)
    other = next(i for i in await entries() if i.startswith("openrouter:"))
    await ask(replace(ctx, forced_model=other))
    assert upstream.chats[-1][0] == EUROPE


def test_the_last_check_is_independent_from_the_router():
    m = ModelInfo("mistral", SMALL, SMALL, capabilities={"europe"})
    enforce_pc(m, "mistral", frozenset())
    enforce_pc(ModelInfo("onemin", "x", "x"), "none", frozenset({"onemin"}))
    unchecked = replace(m, capabilities=set())
    for wrong, confirmed in ((m, "none"), (unchecked, "mistral"), (ModelInfo("openai", "x", "x"), "openai")):
        with pytest.raises(PrivacyViolation):
            enforce_pc(wrong, confirmed, frozenset())


async def test_search_and_images_follow_the_rule(europe, ctx, upstream):
    with pytest.raises(PrivacyViolation):
        await web.search(ctx, "réglage")
    with pytest.raises(PrivacyViolation):
        await images.paint(ctx, "une image", "1:1")
    assert not upstream.searches and not upstream.drawings
    tool = ToolContext(ctx.user_id, "memory", "assistant", call=ctx)
    assert "données du PC" in (static_denial(tool, BUILTIN["web_search"], None) or "")
    tool.call = replace(ctx, pc_allowed=frozenset({"openrouter"}))
    assert static_denial(tool, BUILTIN["web_search"], None) is None


async def mark(conversation, **meta):
    async with session_maker()() as db:
        q = select(Message).where(Message.conversation_id == uuid.UUID(conversation), Message.role == "assistant")
        m = (await db.execute(q.order_by(Message.created_at.desc()).limit(1))).scalar_one()
        m.meta = {**m.meta, "pc_data": True, **meta}
        await db.commit()


async def test_the_rest_of_the_conversation_follows_the_rule(europe, alice, upstream):
    c = await alice.conversation()
    await alice.say(c["id"], "Bonjour")
    await mark(c["id"])
    sent = len(upstream.chats)
    assert event(await alice.say(c["id"], "Et ensuite ?"), "error")["code"] == "aucun_fournisseur_europeen"
    assert len(upstream.chats) == sent
    await confirm(alice)
    assert event(await alice.say(c["id"], "Et ensuite ?"), "done")
    assert upstream.chats[-1][0] == EUROPE
    other = await alice.conversation()
    assert event(await alice.say(other["id"], "Bonjour"), "done")
    assert upstream.chats[-1][0] != EUROPE


async def test_an_agreement_lasts_for_the_conversation(europe, alice, upstream):
    c = await alice.conversation()
    await alice.say(c["id"], "Bonjour")
    await mark(c["id"], pc_allowed=["openrouter"])
    assert event(await alice.say(c["id"], "Et ensuite ?"), "done")
    assert upstream.chats[-1][0] == "openrouter.ai"


async def test_missions_and_memories_receive_nothing_from_the_pc(europe, alice, upstream):
    upstream.queue("Le mot de passe du wifi est SECRET-DU-PC, dans tes réglages réseau.")
    c = await alice.conversation(operating_mode="auto")
    await alice.say(c["id"], "Bonjour, regarde mon réseau")
    await mark(c["id"])
    sent = len(upstream.chats)
    async with session_maker()() as db:
        assert await extract_memories(db, uuid.UUID(c["id"]), "auto") == 0
    assert len(upstream.chats) == sent
    await alice.patch(f"/api/v1/conversations/{c['id']}", json={"operating_mode": "agent"})
    started = event(await alice.say(c["id"], "Calcule 6*7"), "mission")
    async with session_maker()() as db:
        assert "SECRET" not in (await db.get_one(Mission, uuid.UUID(started["id"]))).objective


async def test_a_file_made_from_the_pc_stays_out_of_missions(europe, alice, upstream):
    user = (await alice.get("/api/v1/me")).json()["id"]
    c = await alice.conversation()
    await alice.say(c["id"], "Bonjour")
    r = await alice.post("/api/v1/documents", content=b"Le code du portail est 4471", headers={"X-File-Name": "a.txt"},
                         params={"conversation_id": c["id"]})  # fmt: skip
    agent = ToolContext(uuid.UUID(user), "memory", "recherche")
    search, read = BUILTIN["documents_search"].handler, BUILTIN["document_read"].handler
    assert "4471" in await search(agent, {"query": "code portail"})
    await mark(c["id"])
    assert "4471" not in await search(agent, {"query": "code portail"})
    with pytest.raises(OriaError, match="réservées"):
        await read(agent, {"document_id": r.json()["id"]})
