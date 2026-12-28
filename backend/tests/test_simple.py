"""Questions simples : fournisseur réservé (Mistral ou OpenAI) et réflexion allégée."""

import pytest
from pydantic import SecretStr

from app.database.session import session_maker
from app.providers.base import ChatMessage, ChatRequest, ToolCall, ToolDefinition
from app.providers.openai_compatible import MistralProvider, OpenAIProvider, OpenRouterProvider, _text
from app.router.registry import refresh_registry
from app.services import llm
from tests.conftest import event
from tests.test_registry_providers import entries
from tests.upstream import Reply, model

HOST = "api.mistral.ai"
HARD = "Démontre ce théorème étape par étape, de façon rigoureuse et détaillée."


@pytest.fixture
async def mistral(upstream, settings, monkeypatch):
    effort = {"supported_efforts": ["max", "high", "low"]}
    upstream.catalog.append(model("mistralai/mistral-5-nano", 0.00000004, 0.0000001, 45, reasoning=effort))
    settings(mistral_api_key=SecretStr("cle"), onemin_api_key=SecretStr("cle"))
    monkeypatch.setattr(llm, "_exhausted", {})
    monkeypatch.setattr(MistralProvider, "PAUSE", 0)
    async with session_maker()() as db:
        return await refresh_registry(db)


def provider(events):
    return event(events, "done")["meta"]["routing"]["provider"]


async def test_catalogue_keeps_one_name_per_usable_model(mistral):
    assert mistral["mistral"] == {"configured": True, "ok": True, "models": 1}
    m = (await entries())["mistral:mistral-5-nano"]
    assert m.input_price and m.quality_source == "benchmark" and "effort_low" in m.capabilities


async def test_simple_goes_to_mistral_and_the_rest_elsewhere(mistral, alice, upstream):
    c = await alice.conversation()
    assert provider(await alice.say(c["id"], "quel temps fait il")) == "mistral"
    host, body = upstream.chats[-1]
    assert host == HOST and body["reasoning_effort"] == "low" and "max_tokens" in body
    assert provider(await alice.say(c["id"], HARD)) != "mistral"
    # Le choix de l'utilisateur prime.
    await alice.patch("/api/v1/me", json={"simple_provider": "none"})
    assert provider(await alice.say(c["id"], "Bonjour")) == "onemin"


async def test_incognito_never_uses_mistral(mistral, alice, upstream):
    events = await alice.stream_events("/api/v1/incognito/messages", {"content": "Bonjour"})
    assert provider(events) == "openrouter" and HOST not in {h for h, _ in upstream.chats}


async def test_rate_limit_waits_once_then_hands_over(mistral, alice, upstream):
    c = await alice.conversation()
    upstream.queue(Reply(status=429), "Bonjour !")
    assert provider(await alice.say(c["id"], "Bonjour")) == "mistral"
    upstream.queue(Reply(status=429), Reply(status=429), "Relais.")
    assert provider(await alice.say(c["id"], "Bonjour")) != "mistral"


def request(model, effort="low", tools=()):
    past = ChatMessage("assistant", "", tool_calls=[ToolCall("call_abcdef", "t", {})], extra={"reasoning_details": [1]})
    answer = ChatMessage("tool", "ok", tool_call_id="call_abcdef")
    return ChatRequest(model, [past, answer], list(tools), 100, effort=effort)


def test_mistral_payload():
    body = MistralProvider("https://x", "k", None).payload(request("mistral-5-nano"))  # type: ignore[arg-type]
    call, answer = body["messages"]
    assert call["tool_calls"][0]["id"] == answer["tool_call_id"] and len(answer["tool_call_id"]) == 9
    assert "reasoning_details" not in call
    thought = {"type": "thinking", "thinking": [{"type": "text", "text": "non"}]}
    assert _text([thought, {"type": "text", "text": "oui"}]) == "oui"


def test_effort_is_sent_the_way_each_provider_expects():
    tool = ToolDefinition("t", "d", {"type": "object"})
    openai = OpenAIProvider("https://x", "k", None)  # type: ignore[arg-type]
    assert openai.payload(request("gpt-6-luna"))["reasoning_effort"] == "low"
    assert openai.payload(request("gpt-6-luna", tools=[tool]))["reasoning_effort"] == "none"
    router = OpenRouterProvider("https://x", "k", None)  # type: ignore[arg-type]
    body = router.payload(request("a/b"))
    assert body["reasoning"] == {"effort": "low"} and "preferred_max_latency" in body["provider"]
    assert not {"reasoning", "provider"} & set(router.payload(request("a/b", None)))
