"""Questions simples : fournisseur réservé (Mistral ou OpenAI) et réflexion allégée."""

import asyncio
import time
import uuid

import pytest
from pydantic import SecretStr

from app.database.session import session_maker
from app.providers.base import (
    ChatMessage,
    ChatRequest,
    ConnectionTimer,
    ModelInfo,
    ProviderError,
    TextDelta,
    ToolCall,
    ToolDefinition,
    raise_for_status,
)
from app.providers.openai_compatible import MistralProvider, OneMinProvider, OpenAIProvider, OpenRouterProvider, _text
from app.router.classifier import classify
from app.router.registry import refresh_registry
from app.router.selector import delay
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
    body = router.payload(request("a/b", None))
    assert "reasoning" not in body and body["provider"]["preferred_min_throughput"]


class Silent(OpenRouterProvider):
    """Accepte la demande, puis ne dit plus rien."""

    async def stream_chat(self, req):
        await asyncio.sleep(30)
        yield TextDelta("trop tard")


async def test_a_silent_model_hands_over(alice, registry, monkeypatch):
    real, calls = llm.get_providers, []

    async def providers(db):
        found = await real(db)
        calls.append(1)
        return {**found, "openrouter": Silent("https://x", "k", None)} if len(calls) == 1 else found

    monkeypatch.setattr(llm, "get_providers", providers)
    monkeypatch.setattr(llm, "LIGHT_PATIENCE", 0.1)
    monkeypatch.setattr(llm, "PATIENCE", 0.1)
    monkeypatch.setattr(llm, "_observed", {})
    c = await alice.conversation()
    events = await alice.say(c["id"], "Bonjour")
    meta = event(events, "done")["meta"]
    assert event(events, "escalation")["reason"] == "Le modèle tardait trop à répondre."
    slow, good = meta["attempts"]
    assert slow["model"] != good["model"] and slow["wait_ms"] is None and good["wait_ms"] is not None
    assert meta["timing"]["first_ms"] <= meta["timing"]["total_ms"]
    # Le modèle muet est retenu comme lent, l'autre avec son délai réel.
    assert llm._observed[slow["model"]] >= 100 and good["model"] in llm._observed


async def test_an_empty_account_is_set_aside_until_the_registry_is_refreshed(mistral, alice, upstream):
    c = await alice.conversation()
    upstream.queue(Reply(status=402), "Relais.")
    assert provider(await alice.say(c["id"], "Bonjour")) != "mistral"
    seen = len(upstream.chats)
    assert len(event(await alice.say(c["id"], "Bonjour"), "done")["meta"]["attempts"]) == 1
    assert upstream.chats[seen][0] != HOST
    await alice.post("/api/v1/models/refresh")
    assert provider(await alice.say(c["id"], "Bonjour")) == "mistral"


async def test_a_slow_favourite_loses_its_priority(mistral, alice, monkeypatch):
    names = {"mistral:mistral-5-nano": 20_000} | {i: 20_000 for i in await entries() if i.startswith("onemin:")}
    monkeypatch.setattr(llm, "_observed", names)
    c = await alice.conversation()
    assert provider(await alice.say(c["id"], "Bonjour")) == "openrouter"


async def test_forced_reflection_is_presumed_slow():
    thinker = {"id": "x/t", "reasoning": {"mandatory": True, "default_effort": "max", "supported_efforts": ["max", "low"]},
               "pricing": {"prompt": "0.1", "completion": "0.1"}}  # fmt: skip
    m = OpenRouterProvider("https://x", "k", None).parse_model(thinker)  # type: ignore[arg-type]
    assert m and "thinks" in m.capabilities and delay(m) is None
    OneMinProvider.restrict(m)  # 1minAI ne transmet pas le réglage de réflexion à ce modèle
    assert delay(m) == 12_000
    m.latency_ms = 900
    assert delay(m) == 900


async def test_patience_leaves_files_and_forced_models_alone(alice):
    info = ModelInfo("openrouter", "a", "a")
    fast = llm.CallContext(uuid.uuid4(), prefer_fast=True)
    assert llm._patience(fast, info, classify("Bonjour"), 0, 8192, True)
    assert llm._patience(fast, info, classify("Bonjour"), 0, 16_000, True) is None
    assert llm._patience(fast, info, classify("Bonjour"), llm.MAX_ESCALATIONS, 8192, True) is None
    chosen = llm.CallContext(uuid.uuid4(), prefer_fast=True, forced_model="openrouter:a")
    assert llm._patience(chosen, info, classify("Bonjour"), 0, 8192, True) is None


async def test_a_broken_gateway_is_left_at_once(mistral, alice, upstream):
    await alice.patch("/api/v1/me", json={"simple_provider": "none"})
    c = await alice.conversation()
    upstream.down = {"api.1min.ai"}
    first = event(await alice.say(c["id"], "Bonjour"), "done")["meta"]
    assert [a["model"].startswith("onemin:") for a in first["attempts"]] == [True, False]
    # Pendant quelques minutes, la question suivante ne passe même plus par lui.
    second = event(await alice.say(c["id"], "Bonjour"), "done")["meta"]
    assert len(second["attempts"]) == 1 and second["routing"]["provider"] != "onemin"


async def test_a_slow_connection_is_logged(capfd, monkeypatch):
    timer = ConnectionTimer("inconnu")
    await timer("connection.connect_tcp.started", {})
    await timer("connection.connect_tcp.complete", {})
    assert "connexion_lente" not in capfd.readouterr().out
    await timer("connection.connect_tcp.failed", {})
    assert "connexion_lente" in capfd.readouterr().out


async def test_every_provider_is_tried_before_giving_up(mistral, alice, upstream, settings):
    settings(anthropic_api_key=SecretStr("cle"))
    async with session_maker()() as db:
        await refresh_registry(db)
    c = await alice.conversation()
    upstream.queue(Reply(status=402), Reply(status=503), Reply(status=401), Reply("Me voilà."))
    done = event(await alice.say(c["id"], "Bonjour"), "done")["meta"]
    assert {a["model"].split(":")[0] for a in done["attempts"]} == {"mistral", "onemin", "openrouter", "anthropic"}
    llm.retry_credits()
    upstream.queue(*[Reply(status=401)] * 4)
    error = event(await alice.say(c["id"], "Bonjour"), "error")
    assert error["message"].startswith("Aucun fournisseur") and "1minAI" in error["message"]


TIER = '{"error": {"message": "This model is not available in your subscription tier", "code": 403}}'


async def test_a_model_refused_to_this_account_is_replaced(registry, alice, upstream):
    c = await alice.conversation()
    upstream.queue(Reply(status=403, body=TIER), "Me voilà.")
    refused, used = event(await alice.say(c["id"], "Bonjour"), "done")["meta"]["attempts"]
    vendor = llm.publisher(refused["model"])
    assert used["model"].startswith("openrouter:") and not used["model"].startswith(vendor)
    again = event(await alice.say(c["id"], "Bonjour"), "done")["meta"]["attempts"]
    assert len(again) == 1 and not again[0]["model"].startswith(vendor)
    # Un budget OpenRouter épuisé concerne tout le compte.
    budget = '{"error": {"code": 403, "metadata": {"limit_source": "openrouter_key_limit"}}}'
    with pytest.raises(ProviderError) as spent:
        raise_for_status("openrouter", 403, budget)
    assert spent.value.kind == "credits"


async def test_providers_set_aside_remain_a_last_resort(mistral, alice, upstream, monkeypatch):
    now = time.monotonic()
    monkeypatch.setattr(llm, "_down", {"onemin": now})
    monkeypatch.setattr(llm, "_exhausted", {"mistral": now})
    c = await alice.conversation()
    upstream.queue(Reply(status=401), Reply(status=402), "Rétabli.", "Rétabli.")
    done = event(await alice.say(c["id"], "Bonjour"), "done")["meta"]
    assert done["attempts"][0]["model"].startswith("openrouter:")
    assert not done["routing"]["model"].startswith("openrouter:")
