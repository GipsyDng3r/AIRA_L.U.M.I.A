"""Mails et agenda : Gemini en direct, et lui seul. Aucune boîte n'est encore branchée, seule la règle est en place."""

import uuid
from dataclasses import replace

import pytest
from pydantic import SecretStr
from sqlalchemy import select

from app.core.errors import NoModelAvailable, PrivacyViolation
from app.database.session import session_maker
from app.memory.service import extract_memories
from app.models import Message, User
from app.privacy.policy import enforce_mail
from app.providers.base import ChatMessage, ModelInfo
from app.router.classifier import classify
from app.router.registry import refresh_registry
from app.services import images, llm, web
from app.tools.base import ToolContext, static_denial
from app.tools.builtin import BUILTIN
from tests.conftest import event
from tests.upstream import model

GOOGLE = "generativelanguage.googleapis.com"
ASK = [ChatMessage("user", "Résume ce mail")]


@pytest.fixture
async def gemini(upstream, settings):
    """Le même modèle existe chez OpenRouter : ce chemin-là ne convient pas."""
    upstream.catalog.append(model("google/gemini-test", 0.0000001, 0.0000004, 60, vision=True))
    settings(gemini_api_key=SecretStr("cle"), onemin_api_key=SecretStr("cle"))
    async with session_maker()() as db:
        await refresh_registry(db)


@pytest.fixture
async def ctx(alice):
    async with session_maker()() as db:
        user = (await db.execute(select(User))).scalars().first()
    return llm.CallContext(user.id, mail_data=True, prefer_fast=True)


async def test_only_direct_gemini_receives_mail(gemini, ctx, upstream):
    result = await llm.complete(ctx, ASK, classify("Résume ce mail"))
    assert result.decision.model.provider == "gemini" and {h for h, _ in upstream.chats} == {GOOGLE}
    forced = replace(ctx, forced_model="openrouter:google/gemini-test")
    assert (await llm.complete(forced, ASK, classify("Résume ce mail"))).decision.model.provider == "gemini"
    for provider in ("openrouter", "onemin", "mistral"):
        with pytest.raises(PrivacyViolation):
            enforce_mail(ModelInfo(provider, "google/gemini-test", "x"))


async def test_a_gemini_outage_has_no_fallback(gemini, ctx, upstream):
    upstream.down.add(GOOGLE)
    with pytest.raises(llm.CallFailed):
        await llm.complete(ctx, ASK, classify("Résume ce mail"))
    assert {h for h, _ in upstream.chats} == {GOOGLE}


async def test_without_a_key_nothing_leaves(registry, ctx, upstream):
    before = len(upstream.chats)
    with pytest.raises(NoModelAvailable) as refused:
        await llm.complete(ctx, ASK, classify("Résume ce mail"))
    assert refused.value.code == "gemini_requis" and len(upstream.chats) == before


async def test_search_and_images_are_refused(gemini, ctx, upstream):
    with pytest.raises(PrivacyViolation):
        await web.search(ctx, "objet du mail")
    with pytest.raises(PrivacyViolation):
        await images.paint(ctx, "une image", "1:1")
    # Même un accord donné pour le PC n'ouvre pas les mails.
    tool = ToolContext(ctx.user_id, "memory", "assistant", call=replace(ctx, pc_allowed=frozenset({"openrouter"})))
    assert "Gemini" in (static_denial(tool, BUILTIN["web_search"], None) or "")


async def test_the_rest_of_the_conversation_stays_with_gemini(gemini, alice, upstream):
    c = await alice.conversation()
    assert event(await alice.say(c["id"], "Bonjour"), "done")
    async with session_maker()() as db:
        q = select(Message).where(Message.conversation_id == uuid.UUID(c["id"]), Message.role == "assistant")
        m = (await db.execute(q)).scalar_one()
        m.meta = {**m.meta, "mail_data": True}
        await db.commit()
    upstream.requests.clear()
    assert event(await alice.say(c["id"], "Et qui l'a envoyé ?"), "done")
    async with session_maker()() as db:
        assert await extract_memories(db, uuid.UUID(c["id"]), "auto") == 0
    assert {h for h, _ in upstream.chats} == {GOOGLE}
    # La réponse suivante ne lève pas la règle : chaque réponse la reporte.
    async with session_maker()() as db:
        metas = (await db.execute(q.with_only_columns(Message.meta))).scalars().all()
        assert all(m.get("mail_data") for m in metas)
