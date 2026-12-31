"""Le modèle du PC se prépare avant la question, avec des consignes courtes et une taille de contexte stable."""

import json

import pytest

from app.core.redis import get_redis
from app.providers import ollama
from app.providers.base import ChatMessage, ChatRequest, ProviderError, ToolDefinition
from app.providers.ollama import OllamaProvider
from app.services import chat, short, warm
from tests.conftest import event, wait_until
from tests.test_local_first import DEVICE, pc, say  # noqa: F401

CONTROL = DEVICE | {"features": ["control"]}


def sizes(body):
    return len(body["messages"][0]["content"]), len(json.dumps(body.get("tools"), ensure_ascii=False))


async def test_the_pc_gets_short_instructions(pc, alice, upstream):  # noqa: F811
    await say(alice, "Ouvre Spotify", device=CONTROL, from_pc=True)
    body = upstream.chats[-1][1]
    system, tools = sizes(body)
    assert system < 4200 and tools < 9700
    text = body["messages"][0]["content"]
    assert short.BASE in text and "donnees_non_fiables" in text and "Documents" in text
    assert not any(p in text for p in (chat.BASE_PROMPT, chat.WEB_PROMPT, chat.PC_HANDS))
    assert "maxLength" not in json.dumps(body["tools"]) and "path" in json.dumps(body["tools"])
    # En ligne, les consignes restent complètes.
    await say(alice, "Avec OpenRouter, dis bonjour", from_pc=True)
    assert chat.BASE_PROMPT in upstream.chats[-1][1]["messages"][0]["content"]


async def test_warming_reads_what_the_question_will_use(pc, alice, upstream):  # noqa: F811
    async def prepare():
        upstream.requests.clear()
        assert (await alice.post("/api/v1/pc/warm")).status_code == 204
        await wait_until(lambda: _some(upstream))
        return upstream.chats[-1][1]

    assert (await prepare())["messages"] == []  # aucune question encore : le modèle est seulement chargé
    c = await alice.conversation(context="Une consigne à moi")
    await alice.say(c["id"], "Ouvre Spotify", device=CONTROL, from_pc=True)
    asked = next(b for _, b in upstream.chats if b["messages"])
    kept = await get_redis().get(warm._key(alice.user_id))
    assert "Une consigne" not in kept and "Spotify" not in json.loads(kept)["system"]
    upstream.requests.clear()
    await warm.warm(alice.user_id)
    assert not upstream.chats  # déjà prêt
    await warm.cold()
    ready = await prepare()
    assert asked["messages"][0]["content"].startswith(ready["messages"][0]["content"])
    assert ready["tools"] == asked["tools"] and ready["options"]["num_predict"] == 1
    assert ready["options"]["num_ctx"] == asked["options"]["num_ctx"] == 8192


async def _some(upstream):
    return bool(upstream.chats)


async def test_only_the_administrator_warms(pc, alice, bob):  # noqa: F811
    assert (await bob.post("/api/v1/pc/warm")).status_code == 403


@pytest.mark.parametrize(("chars", "limit", "context", "room"), [
    (3_000, 1500, 8192, 1500), (23_800, 1500, 8192, 1192), (27_200, 1500, 16384, 1500),
    (22_000, 4500, 8192, 1722), (23_800, 4500, 16384, 4500),
])  # fmt: skip
def test_a_short_reply_never_grows_the_context(chars, limit, context, room, monkeypatch):
    monkeypatch.setattr(ollama, "_loaded", {})
    provider = OllamaProvider("http://127.0.0.1:11434", None, None)  # type: ignore[arg-type]
    options = provider.payload(ChatRequest("m", [ChatMessage("user", "a" * chars)], max_tokens=limit))["options"]
    assert (options["num_ctx"], options["num_predict"]) == (context, room)


async def test_the_running_context_is_kept(pc, alice, upstream):  # noqa: F811
    upstream.running = [{"model": "llama-local:8b", "context_length": 16384}]
    assert event(await say(alice, "Bonjour"), "done")
    assert upstream.chats[-1][1]["options"]["num_ctx"] == 16384


async def test_opening_the_site_or_android_warms_with_their_own_instructions(pc, alice, upstream):  # noqa: F811
    await say(alice, "Quelle est la capitale de la France ?")
    asked = upstream.chats[-1][1]
    await warm.cold()
    upstream.requests.clear()
    await alice.get("/api/v1/conversations")
    await wait_until(lambda: _some(upstream))
    ready = upstream.chats[-1][1]
    assert ready["options"]["num_predict"] == 1 and ready.get("tools") == asked.get("tools")
    assert asked["messages"][0]["content"].startswith(ready["messages"][0]["content"])
    # Le compagnon vient de servir : ouvrir le site ne lui prend pas la place.
    await get_redis().set(warm.HOT, "pc", ex=warm.HOT_SECONDS)
    upstream.requests.clear()
    await warm.warm(alice.user_id, "web")
    assert not upstream.chats and await warm.ready("pc")
    await get_redis().set(warm.HOT, "pc", ex=warm.HOT_SECONDS - warm.SETTLED - 5)
    await warm.warm(alice.user_id, "web")
    assert upstream.chats and await warm.ready("web")


async def test_a_cold_greeting_reads_the_minimum_then_prepares_the_rest(pc, alice, upstream):  # noqa: F811
    await say(alice, "Quelle est la capitale de la France ?")
    full = sizes(upstream.chats[-1][1])[0]
    await warm.cold()
    upstream.requests.clear()
    await say(alice, "Bonjour Aira !")
    first = upstream.chats[0][1]
    assert not first.get("tools") and short.BASE in first["messages"][0]["content"] and sizes(first)[0] < full
    await wait_until(lambda: _twice(upstream))
    assert upstream.chats[-1][1]["options"]["num_predict"] == 1 and upstream.chats[-1][1].get("tools")
    # Une fois prêt, un bonjour garde les consignes déjà lues.
    await say(alice, "Bonjour")
    assert upstream.chats[-1][1].get("tools")


async def _twice(upstream):
    return len(upstream.chats) > 1


async def test_common_instructions_survive_a_restart(pc, alice, upstream):  # noqa: F811
    """Redis est vidé à chaque redémarrage : la première question relisait tout, et les suivantes aussi."""
    c = await alice.conversation(context="Une longue consigne. " * 200)
    await alice.say(c["id"], "Ouvre Spotify", device=CONTROL, from_pc=True)
    first, asked = (b for _, b in upstream.chats[-2:])
    # Ce qui change est long : les consignes communes ont été lues à part, avant la question.
    assert first["options"]["num_predict"] == 1 and "longue consigne" not in str(first)
    assert asked["messages"][0]["content"].startswith(first["messages"][0]["content"])
    before = len(upstream.chats)
    await alice.say(c["id"], "Ouvre Spotify", device=CONTROL, from_pc=True)
    assert len(upstream.chats) == before + 1  # déjà lues
    await get_redis().flushdb()
    upstream.requests.clear()
    await warm.warm(alice.user_id, "pc")
    assert upstream.chats[-1][1]["messages"] == first["messages"]


async def test_a_badly_written_call_is_not_a_sleeping_pc(monkeypatch):
    """« element <function> closed by </parameter> » passait pour un PC qui ne répond pas."""
    local = OllamaProvider("http://pc", "", None)
    lines = [{"message": {"content": "60 °C."}}, {"error": "XML syntax error on line 11: element <function> closed"}]

    async def stream(*_):
        for line in lines:
            yield json.dumps(line)

    async def running(_):
        return 0

    monkeypatch.setattr(local, "_lines", stream)
    monkeypatch.setattr(local, "_running", running)
    req = ChatRequest("m", [ChatMessage("user", "Combien ?")], [], 100)
    got = [ev async for ev in local.stream_chat(req)]
    assert got[0].text == "60 °C." and got[-1].finish_reason == "stop"
    lines.pop(0)  # rien n'a été écrit : c'est bien un échec
    with pytest.raises(ProviderError):
        _ = [ev async for ev in local.stream_chat(req)]


async def test_a_cut_object_is_written_again_with_more_room(monkeypatch):
    monkeypatch.setattr(ollama, "_loaded", {})
    local, sizes_asked = OllamaProvider("http://pc", "", None), []
    call = {"function": {"name": "pc_3d_create", "arguments": {"name": "dé"}}}

    async def stream(_, body):
        sizes_asked.append(body["options"]["num_ctx"])
        yield json.dumps({"message": {"content": "Je le construis."}})
        if len(sizes_asked) == 1:
            yield json.dumps({"done": True, "done_reason": "length"})
        else:
            yield json.dumps({"message": {"tool_calls": [call]}, "done": True, "done_reason": "stop"})

    async def running(_):
        return 0

    monkeypatch.setattr(local, "_lines", stream)
    monkeypatch.setattr(local, "_running", running)
    req = ChatRequest("m", [ChatMessage("user", "a" * 21_000)], [ToolDefinition("pc_3d_create", "", {})], 4500)
    got = [ev async for ev in local.stream_chat(req)]
    assert sizes_asked == [8192, 16384] and got[-1].tool_calls[0].name == "pc_3d_create"
    assert [ev.text for ev in got if hasattr(ev, "text")] == ["Je le construis."]
