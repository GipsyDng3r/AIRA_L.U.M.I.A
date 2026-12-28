from decimal import Decimal

import pytest
from pydantic import SecretStr
from sqlalchemy import select

from app import worker
from app.database.session import session_maker
from app.models import ModelEntry, ProviderCredential
from app.providers.anthropic import AnthropicProvider
from app.providers.base import ChatMessage, ChatRequest, Completed, ProviderError, TextDelta, ToolCall, ToolDefinition, Usage
from app.providers.gemini import GeminiProvider
from app.providers.registry import get_providers, http_client
from app.router.registry import load_models, refresh_registry
from tests.upstream import Reply


async def entries():
    async with session_maker()() as db:
        return {m.id: m for m in (await db.execute(select(ModelEntry))).scalars()}


async def collect(provider, request):
    return [e async for e in provider.stream_chat(request)]


async def test_catalog_is_filtered_priced_and_scored(local_registry):
    models = await entries()
    assert set(models) == {
        "openrouter:petit/leger", "openrouter:moyen/polyvalent", "openrouter:anthropic/claude-opus-9.1",
        "openrouter:sans/outils", "openrouter:gratuit/modele:free", "ollama:llama-local:8b",
    }  # fmt: skip
    top = models["openrouter:anthropic/claude-opus-9.1"]
    assert top.input_price == Decimal("0.000005") and top.quality == 1.0 and top.quality_source == "benchmark"
    assert top.price_source == "openrouter" and top.price_updated_at
    assert models["openrouter:petit/leger"].quality == pytest.approx(25 / 70, abs=0.01)
    assert models["ollama:llama-local:8b"].is_local


async def test_refresh_updates_prices_and_retires_models(registry, upstream):
    upstream.catalog = [dict(upstream.catalog[0], pricing={"prompt": "0.000009", "completion": "0.00001"})]
    async with session_maker()() as db:
        await refresh_registry(db)
    models = await entries()
    assert models["openrouter:petit/leger"].input_price == Decimal("0.000009")
    assert not models["openrouter:moyen/polyvalent"].available


async def test_outage_keeps_cloud_models_but_not_local_ones(local_registry, upstream):
    upstream.down = {"openrouter.ai", "127.0.0.1"}
    async with session_maker()() as db:
        report = await refresh_registry(db)
    assert not report["openrouter"]["ok"]
    models = await entries()
    assert models["openrouter:petit/leger"].available and not models["ollama:llama-local:8b"].available


async def test_direct_anthropic_gets_price_from_public_catalog(upstream, settings):
    settings(openrouter_api_key=None, anthropic_api_key=SecretStr("cle"))
    async with session_maker()() as db:
        await refresh_registry(db)
    model = (await entries())["anthropic:claude-opus-9-1"]
    assert model.input_price == Decimal("0.000005") and model.price_source == "catalogue_openrouter"
    assert model.context_window == 500000 and "openrouter:petit/leger" not in await entries()


async def test_ollama_cloud_models_are_not_local(upstream):
    upstream.local = {"models": [{"name": "gros:cloud", "model": "gros:cloud", "remote_host": "https://ollama.com"}]}
    async with session_maker()() as db:
        await refresh_registry(db)
    assert not any(m.is_local for m in (await entries()).values())


async def test_admin_toggles_model_and_user_cannot(registry, alice, bob):
    url = "/api/v1/models/openrouter:petit/leger"
    assert (await bob.patch(url, json={"enabled": False})).status_code == 403
    assert (await alice.patch(url, json={"enabled": False})).json()["enabled"] is False
    assert (await bob.post("/api/v1/models/refresh")).status_code == 403


async def test_credentials_are_encrypted_and_never_returned(alice, bob, settings):
    settings(openrouter_api_key=None)
    body = {"value": "sk-or-ultra-secret-123"}
    assert (await bob.put("/api/v1/providers/openrouter/credential", json=body)).status_code == 403
    assert (await alice.put("/api/v1/providers/openrouter/credential", json=body)).status_code == 204
    r = await alice.get("/api/v1/providers")
    assert "ultra-secret" not in r.text
    assert next(p for p in r.json() if p["name"] == "openrouter")["source"] == "interface"
    async with session_maker()() as db:
        row = (await db.execute(select(ProviderCredential))).scalar_one()
        assert "ultra-secret" not in row.encrypted_value
        assert (await get_providers(db))["openrouter"].api_key == "sk-or-ultra-secret-123"


REQUEST = ChatRequest(
    "m",
    [
        ChatMessage("system", "S"),
        ChatMessage("user", "Q"),
        ChatMessage("assistant", "", tool_calls=[ToolCall("c1", "f", {"x": 1})]),
        ChatMessage("tool", "R", tool_call_id="c1", tool_name="f"),
    ],
    [ToolDefinition("f", "d", {"type": "object", "properties": {"x": {"type": "integer"}}, "additionalProperties": False})],
)


async def test_openai_compatible_stream_and_payload(upstream):
    async with session_maker()() as db:
        p = (await get_providers(db))["openrouter"]
    upstream.queue(Reply("Salut toi", tools=[("f", {"x": 42})], cost=0.5))
    events = await collect(p, REQUEST)
    assert "".join(e.text for e in events if isinstance(e, TextDelta)) == "Salut toi"
    assert next(e for e in events if isinstance(e, Usage)).cost == Decimal("0.5")
    done = events[-1]
    assert isinstance(done, Completed) and done.tool_calls[0].arguments == {"x": 42}
    sent = upstream.chats[-1][1]
    assert sent["messages"][2]["tool_calls"][0]["function"]["arguments"] == '{"x": 1}'
    assert sent["messages"][3] == {"role": "tool", "tool_call_id": "c1", "content": "R"}


async def test_truncated_stream_is_an_error_not_a_short_answer(upstream):
    async with session_maker()() as db:
        p = (await get_providers(db))["openrouter"]
    upstream.queue(Reply("Début de rép", finish="coupure"))
    with pytest.raises(ProviderError):
        await collect(p, REQUEST)


async def test_anthropic_stream_and_signed_blocks_roundtrip(upstream):
    p = AnthropicProvider("https://api.anthropic.com", "k", http_client())
    upstream.queue(Reply("Bonjour", tools=[("f", {"x": 2})]))
    events = await collect(p, REQUEST)
    done = events[-1]
    assert done.finish_reason == "tool_calls" and done.tool_calls[0].arguments == {"x": 2}
    sent = upstream.chats[-1][1]
    assert sent["system"] == "S" and [x["role"] for x in sent["messages"]] == ["user", "assistant", "user"]
    assert sent["messages"][2]["content"][0]["type"] == "tool_result"
    back = p.payload(ChatRequest("m", [ChatMessage("assistant", "Bonjour", extra=done.extra)]))
    assert back["messages"][0]["content"][0] == {"type": "thinking", "thinking": "hum", "signature": "sig"}


def test_gemini_payload_shape():
    body = GeminiProvider("https://x", "k", http_client()).payload(REQUEST)
    assert [c["role"] for c in body["contents"]] == ["user", "model", "user"]
    assert body["contents"][2]["parts"][0]["functionResponse"]["name"] == "f"
    assert "additionalProperties" not in body["tools"][0]["functionDeclarations"][0]["parameters"]


async def test_error_never_contains_the_upstream_body(upstream):
    async with session_maker()() as db:
        p = (await get_providers(db))["openrouter"]
    upstream.queue(Reply(status=400, body="your prompt 'mon secret' is bad"))
    with pytest.raises(ProviderError) as e:
        await collect(p, REQUEST)
    assert "secret" not in str(e.value) + e.value.user_message


async def test_refused_openrouter_key_is_reported_although_the_catalog_is_public(registry, upstream):
    upstream.bad_key = True
    async with session_maker()() as db:
        report = await refresh_registry(db)
        assert not report["openrouter"]["ok"] and "refusée" in report["openrouter"]["error"]
        assert not await load_models(db)


async def test_a_failed_start_is_retried_soon(upstream, monkeypatch, capfd):
    monkeypatch.setattr(worker, "_refreshed", False)
    monkeypatch.setattr(worker, "_failures", 0)
    monkeypatch.setattr(worker, "_retry_at", 0.0)
    upstream.down = {"openrouter.ai", "127.0.0.1"}
    await worker.refresh_if_stale()
    assert "ConnectError" in capfd.readouterr().out and not worker._refreshed
    upstream.down = {"127.0.0.1"}
    await worker.refresh_if_stale()  # trop tôt
    assert not worker._refreshed
    monkeypatch.setattr(worker, "_retry_at", 0.0)
    await worker.refresh_if_stale()
    assert worker._refreshed and "openrouter:moyen/polyvalent" in await entries()
