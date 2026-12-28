"""1minAI : passerelle à crédits, prioritaire si l'utilisateur le veut, avec relais par OpenRouter."""

import pytest
from pydantic import SecretStr

from app.database.session import session_maker
from app.providers.base import ChatMessage, ChatRequest, ProviderError, ToolCall, ToolDefinition
from app.providers.openai_compatible import OneMinProvider
from app.router.registry import refresh_registry
from app.services import llm
from tests.conftest import event
from tests.test_registry_providers import entries
from tests.upstream import Reply

HOST = "api.1min.ai"


@pytest.fixture
async def onemin(upstream, settings, monkeypatch):
    settings(onemin_api_key=SecretStr("cle"))
    monkeypatch.setattr(llm, "_exhausted", {})
    async with session_maker()() as db:
        return await refresh_registry(db)


async def test_models_get_an_equivalent_price_and_real_limits(onemin):
    assert onemin["onemin"] == {"configured": True, "ok": True, "models": 3}
    known, unknown = (await entries())["onemin:polyvalent"], (await entries())["onemin:inconnu"]
    assert known.price_source == "equivalent_openrouter" and known.input_price and known.quality_source == "benchmark"
    assert "vision" not in known.capabilities and known.context_window == 30_000
    assert unknown.input_price is None


async def test_credits_come_first_then_openrouter_takes_over(onemin, alice, upstream):
    c = await alice.conversation()
    done = event(await alice.say(c["id"], "Bonjour"), "done")
    assert done["meta"]["routing"]["provider"] == "onemin" and upstream.chats[-1][0] == HOST
    assert any("1minAI" in r for r in done["meta"]["routing"]["reasons"])
    upstream.queue(Reply(status=429, body='{"error": {"code": "insufficient_quota"}}'), Reply("Relais."))
    done = event(await alice.say(c["id"], "Encore"), "done")
    assert done["meta"]["routing"]["provider"] == "openrouter"
    # Le compte vide n'est pas sollicité à chaque message.
    calls = len(upstream.chats)
    await alice.say(c["id"], "Et maintenant ?")
    assert len(upstream.chats) == calls + 1 and upstream.chats[-1][0] != HOST


async def test_cost_is_never_presented_as_confirmed(onemin, alice, upstream):
    upstream.queue(Reply(cost=None))
    c = await alice.conversation()
    assert event(await alice.say(c["id"], "Bonjour"), "done")["meta"]["cost_status"] == "estimated"


async def test_preference_can_be_turned_off(onemin, alice, upstream):
    assert (await alice.get("/api/v1/me")).json()["settings"]["prefer_onemin"] is True
    await alice.patch("/api/v1/me", json={"prefer_onemin": False})
    c = await alice.conversation()
    reasons = event(await alice.say(c["id"], "Bonjour"), "done")["meta"]["routing"]["reasons"]
    assert not any("1minAI" in r for r in reasons)


async def test_incognito_never_uses_it(onemin, alice, upstream):
    events = await alice.stream_events("/api/v1/incognito/messages", {"content": "Bonjour"})
    assert event(events, "done")["meta"]["routing"]["provider"] == "openrouter"
    body = {"content": "Bonjour", "forced_model": "onemin:polyvalent"}
    events = await alice.stream_events("/api/v1/incognito/messages", body)
    assert event(events, "error")["code"] == "modele_inadapte"
    assert HOST not in {h for h, _ in upstream.chats}


def test_payload_respects_the_documented_limits():
    p = OneMinProvider("https://x", "k", None)  # type: ignore[arg-type]
    tool = ToolDefinition("t", "d", {"type": "object"})
    past = ChatMessage("assistant", "", tool_calls=[ToolCall("1", "t", {})], extra={"reasoning_details": [1]})
    body = p.payload(ChatRequest("gpt-6-sol", [past], [tool], 100, False, False))
    assert body["reasoning_effort"] == "none" and "reasoning_details" not in body["messages"][0]
    body = p.payload(ChatRequest("kimi-k3", [ChatMessage("user", "x")], [], 100, True, False))
    assert "response_format" not in body and "reasoning_effort" not in body
    with pytest.raises(ProviderError) as e:
        p.payload(ChatRequest("a", [ChatMessage("user", "x" * 100_001)], [], 100, False, False))
    assert e.value.kind == "context"
