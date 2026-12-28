import asyncio
import json
import socket
import uuid

import httpx
import uvicorn
from sqlalchemy import func, select, text

from app.core.redis import get_redis
from app.database.session import session_maker
from app.models import Base, Message, UsageRecord
from tests.conftest import event, wait_until
from tests.upstream import Reply

SECRET = "zanzibar-7731"


async def everything_stored():
    """Toute la base sous forme de texte, points de reprise LangGraph compris."""
    out = []
    async with session_maker()() as db:
        for t in [t.name for t in Base.metadata.sorted_tables] + ["checkpoint_blobs", "checkpoint_writes", "checkpoints"]:
            rows = await db.execute(text(f'SELECT row_to_json(x)::text FROM "{t}" x'))
            out += [r[0] for r in rows]
    return "\n".join(out)


async def test_memory_mode_streams_persists_and_explains(registry, alice, upstream):
    c = await alice.conversation()
    upstream.queue(Reply("Bonjour Alice, ravi de t'aider.", cost=0.0031))
    events = await alice.say(c["id"], "Bonjour")
    names = [e for e, _ in events]
    assert names[0] == "message" and names[1] == "routing" and names[-1] == "done" and names.count("delta") > 1
    routing, done = event(events, "routing"), event(events, "done")
    assert routing["model"] in ("openrouter:petit/leger", "openrouter:sans/outils") and routing["reasons"]
    assert done["meta"]["cost_status"] == "confirmed" and done["meta"]["cost_usd"] == 0.0031
    full = (await alice.get(f"/api/v1/conversations/{c['id']}")).json()
    assert [m["role"] for m in full["messages"]] == ["user", "assistant"]
    assert full["messages"][1]["content"] == "Bonjour Alice, ravi de t'aider." and full["title"] == "Bonjour"
    assert full["spent_usd"] == 0.0031


async def test_history_is_sent_to_the_model(registry, alice, upstream):
    c = await alice.conversation(context="Réponds en vers.")
    await alice.say(c["id"], "Premier message")
    await alice.say(c["id"], "Second message")
    sent = upstream.chats[-1][1]["messages"]
    assert [m["role"] for m in sent] == ["system", "user", "assistant", "user"]
    assert "Réponds en vers." in sent[0]["content"]


async def test_cost_is_labelled_estimated_without_provider_confirmation(registry, alice, upstream):
    c = await alice.conversation(forced_model="openrouter:moyen/polyvalent")
    upstream.queue(Reply(cost=None, tokens=(1000, 100)))
    meta = event(await alice.say(c["id"], "Bonjour"), "done")["meta"]
    assert meta["cost_status"] == "estimated" and abs(meta["cost_usd"] - 0.003) < 1e-9


async def test_incognito_leaves_no_trace(registry, alice, upstream, capfd):
    body = {"content": f"Mon secret est {SECRET}", "history": [{"role": "user", "content": SECRET},
            {"role": "assistant", "content": SECRET}], "texts": [{"name": "n.txt", "text": SECRET}]}  # fmt: skip
    upstream.queue(Reply(f"Compris : {SECRET}"))
    events = await alice.stream_events("/api/v1/incognito/messages", body)
    assert event(events, "done")["id"] is None
    assert SECRET in json.dumps(upstream.chats[-1][1])
    # Une demande sans conservation est transmise au fournisseur.
    assert {"data_collection": "deny", "zdr": True}.items() <= upstream.chats[-1][1]["provider"].items()
    assert SECRET not in await everything_stored()
    redis = get_redis()
    for key in await redis.keys("*"):
        content = await (redis.lrange(key, 0, -1) if await redis.type(key) == "list" else redis.get(key))
        assert SECRET not in key + str(content)
    out = capfd.readouterr()
    assert SECRET not in out.out + out.err and '"event": "requete"' in out.out
    async with session_maker()() as db:
        record = (await db.execute(select(UsageRecord))).scalar_one()  # le coût, lui, reste compté
        assert record.conversation_id is None and record.confirmed_cost
    assert (await alice.get("/api/v1/conversations")).json()["total"] == 0


async def test_incognito_file_extraction_writes_nothing(alice, settings, tmp_path):
    settings(data_dir=tmp_path)
    r = await alice.post("/api/v1/incognito/extract", content=SECRET.encode(), headers={"X-File-Name": "note.txt"})
    assert r.json()["text"] == SECRET and not list(tmp_path.rglob("*"))
    assert SECRET not in await everything_stored()


async def test_incognito_errors_do_not_leak_content_in_logs(registry, alice, upstream, capfd):
    upstream.default = Reply(status=500, body=SECRET)
    events = await alice.stream_events("/api/v1/incognito/messages", {"content": SECRET})
    assert event(events, "error")
    out = capfd.readouterr()
    assert SECRET not in out.out + out.err


async def test_local_mode_only_calls_ollama(local_registry, alice, upstream):
    c = await alice.conversation(privacy_mode="local", strategy="quality")
    upstream.requests.clear()
    events = await alice.say(c["id"], "Propose une architecture logicielle et cherche les dernières nouvelles")
    done = event(events, "done")
    assert upstream.hosts() == {"127.0.0.1"}
    assert done["meta"]["routing"]["is_local"] and done["meta"]["cost_status"] == "local"


async def test_local_mode_refuses_when_no_local_model(alice, upstream, settings):
    upstream.local = {"models": []}
    await alice.post("/api/v1/models/refresh")
    c = await alice.conversation(privacy_mode="local")
    upstream.requests.clear()
    error = event(await alice.say(c["id"], "Bonjour"), "error")
    assert error["code"] == "aucun_modele_local" and not upstream.requests
    status = (await alice.get("/api/v1/privacy/status")).json()["local"]
    assert status["ready"] is False and status["reason"]


async def test_local_mode_refuses_cloud_model_even_when_forced(registry, alice, upstream):
    c = await alice.conversation(privacy_mode="local", forced_model="openrouter:petit/leger")
    upstream.requests.clear()
    assert event(await alice.say(c["id"], "Bonjour"), "error")["code"] == "modele_inadapte"
    assert not upstream.requests


async def test_public_ollama_address_is_not_local(local_registry, alice, upstream, monkeypatch):
    monkeypatch.setattr("app.privacy.policy.ollama_is_private", lambda: False)
    c = await alice.conversation(privacy_mode="local")
    upstream.requests.clear()
    assert event(await alice.say(c["id"], "Bonjour"), "error")["code"] == "confidentialite"
    assert not upstream.chats


async def test_local_failure_never_falls_back_to_cloud(local_registry, alice, upstream):
    c = await alice.conversation(privacy_mode="local")
    upstream.requests.clear()
    upstream.down = {"127.0.0.1"}
    assert event(await alice.say(c["id"], "Bonjour"), "error")
    assert upstream.hosts() == {"127.0.0.1"}


async def test_local_conversation_cannot_be_opened_to_cloud(local_registry, alice):
    c = await alice.conversation(privacy_mode="local")
    await alice.say(c["id"], "Bonjour")
    r = await alice.patch(f"/api/v1/conversations/{c['id']}", json={"privacy_mode": "memory"})
    assert r.status_code == 409


async def test_incognito_cannot_be_a_stored_conversation(alice):
    assert (await alice.post("/api/v1/conversations", json={"privacy_mode": "incognito"})).status_code == 422


async def test_escalation_on_failure_then_success(registry, alice, upstream):
    c = await alice.conversation(strategy="economy")
    upstream.queue(Reply(status=503), Reply("Me voilà."))
    events = await alice.say(c["id"], "Bonjour")
    done = event(events, "done")
    assert event(events, "escalation")["reason"] and len(done["meta"]["attempts"]) == 2
    assert done["meta"]["attempts"][0]["model"] != done["meta"]["attempts"][1]["model"]


async def test_escalation_is_bounded(registry, alice, upstream):
    c = await alice.conversation()
    upstream.default = Reply("")
    upstream.requests.clear()
    assert event(await alice.say(c["id"], "Bonjour"), "error")["code"] == "echec_modele"
    assert len(upstream.chats) == 3


async def test_forced_model_is_never_replaced_silently(registry, alice, upstream):
    c = await alice.conversation(forced_model="openrouter:petit/leger")
    upstream.queue(Reply(status=503))
    upstream.requests.clear()
    error = event(await alice.say(c["id"], "Bonjour"), "error")
    assert len(upstream.chats) == 1 and error["details"]["alternative"]["name"]


async def test_retry_replaces_the_answer(registry, alice, upstream):
    c = await alice.conversation()
    upstream.queue("Première", "Deuxième")
    await alice.say(c["id"], "Bonjour")
    await alice.say(c["id"], "ignoré", retry=True)
    messages = (await alice.get(f"/api/v1/conversations/{c['id']}")).json()["messages"]
    assert [m["content"] for m in messages] == ["Bonjour", "Deuxième"]


async def test_conversations_are_isolated(registry, alice, bob):
    c = await alice.conversation()
    await alice.say(c["id"], f"Secret {SECRET}")
    url = f"/api/v1/conversations/{c['id']}"
    assert (await bob.get(url)).status_code == 404
    assert (await bob.patch(url, json={"title": "x"})).status_code == 404
    assert (await bob.delete(url)).status_code == 404
    assert (await bob.get(f"{url}/export")).status_code == 404
    assert (await bob.post(f"{url}/messages", json={"content": "x"})).status_code == 404
    assert (await bob.get("/api/v1/conversations", params={"q": SECRET})).json()["total"] == 0


async def test_conversation_management(registry, alice):
    p = (await alice.post("/api/v1/projects", json={"name": "Projet"})).json()
    a = await alice.conversation(title="Alpha")
    b = await alice.conversation(title="Beta", project_id=p["id"])
    url = f"/api/v1/conversations/{a['id']}"
    assert (await alice.patch(url, json={"pinned": True, "title": "Alpha 2"})).json()["title"] == "Alpha 2"
    items = (await alice.get("/api/v1/conversations")).json()["items"]
    assert [i["id"] for i in items] == [a["id"], b["id"]]
    only = (await alice.get("/api/v1/conversations", params={"project_id": p["id"]})).json()["items"]
    assert [i["id"] for i in only] == [b["id"]]
    await alice.patch(url, json={"archived": True})
    assert (await alice.get("/api/v1/conversations")).json()["total"] == 1
    await alice.say(b["id"], "Une phrase avec 100% de mots")
    assert (await alice.get("/api/v1/conversations", params={"q": "100% de"})).json()["total"] == 1
    exported = (await alice.get(f"/api/v1/conversations/{b['id']}/export")).json()
    copy = (await alice.post("/api/v1/conversations/import", json=exported)).json()
    again = (await alice.get(f"/api/v1/conversations/{copy['id']}/export")).json()
    assert again["messages"] == exported["messages"]
    assert (await alice.delete(f"/api/v1/conversations/{b['id']}")).status_code == 204
    async with session_maker()() as db:
        left = select(func.count()).select_from(Message).where(Message.conversation_id == b["id"])
        assert (await db.execute(left)).scalar_one() == 0


async def test_foreign_project_is_refused(alice, bob):
    p = (await alice.post("/api/v1/projects", json={"name": "P"})).json()
    assert (await bob.post("/api/v1/conversations", json={"project_id": p["id"]})).status_code == 404


async def test_stopping_generation_keeps_partial_text_and_cost(registry, alice, app, upstream, monkeypatch):
    """Vrai serveur : la coupure de connexion doit interrompre l'appel au fournisseur."""
    closed = asyncio.Event()

    class Slow(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'data: {"choices": [{"delta": {"content": "Debut "}}]}\n\n'
            await asyncio.sleep(60)

        async def aclose(self):
            closed.set()

    original = upstream.handle

    async def handle(request):
        if request.url.path.endswith("/chat/completions"):
            return httpx.Response(200, stream=Slow())
        return original(request)

    monkeypatch.setattr("app.providers.registry._client", httpx.AsyncClient(transport=httpx.MockTransport(handle)))
    c = await alice.conversation()
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, port=port, log_level="error", lifespan="off"))
    task = asyncio.create_task(server.serve())
    await wait_until(lambda: asyncio.sleep(0, server.started))
    async with httpx.AsyncClient(headers=alice.headers, trust_env=False) as client:
        url = f"http://127.0.0.1:{port}/api/v1/conversations/{c['id']}/messages"
        async with client.stream("POST", url, json={"content": "Bonjour"}) as r:
            async for line in r.aiter_lines():
                if "Debut" in line:
                    break
    await asyncio.wait_for(closed.wait(), 5)

    async def saved():
        messages = (await alice.get(f"/api/v1/conversations/{c['id']}")).json()["messages"]
        return messages[1] if len(messages) == 2 else None

    message = await wait_until(saved)
    assert message["status"] == "interrupted" and message["content"] == "Debut "

    async def settled():
        async with session_maker()() as db:
            return (await db.execute(select(UsageRecord.status))).scalar_one() == "estimated"

    await wait_until(settled)
    server.should_exit = True
    await task


async def test_account_export_and_erasure(registry, alice, bob, settings, tmp_path):
    settings(data_dir=tmp_path)
    c = await bob.conversation()
    await bob.say(c["id"], f"Garde {SECRET}")
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 20
    await bob.post("/api/v1/documents", content=png, headers={"X-File-Name": "photo.png"})
    assert SECRET in (await bob.get("/api/v1/me/export")).text
    assert (await bob.post("/api/v1/me/delete", json={"password": "faux"})).status_code == 401
    assert (await bob.post("/api/v1/me/delete", json={"password": "motdepasse-solide"})).status_code == 204
    stored = await everything_stored()
    assert SECRET not in stored and str(bob.user_id) not in stored
    assert not [p for p in tmp_path.rglob("*") if p.is_file()]


async def test_retention_removes_old_unpinned_conversations(alice):
    from app.privacy.data import apply_retention

    await alice.patch("/api/v1/me", json={"retention_days": 30})
    old, pinned, recent = [await alice.conversation(title=t) for t in ("vieille", "épinglée", "récente")]
    await alice.patch(f"/api/v1/conversations/{pinned['id']}", json={"pinned": True})
    async with session_maker()() as db:
        await db.execute(
            text("UPDATE conversations SET updated_at = now() - interval '40 days' WHERE id = ANY(:ids)"),
            {"ids": [uuid.UUID(x["id"]) for x in (old, pinned)]},
        )
        await db.commit()
        assert await apply_retention(db) == 1
    left = {i["title"] for i in (await alice.get("/api/v1/conversations")).json()["items"]}
    assert left == {"épinglée", "récente"} and recent


def test_log_redaction():
    from app.core.logging import redact_processor

    event = {"event": "x sk-abcdefghijklmnop", "content": SECRET, "nested": {"api_key": SECRET, "n": 3},
             "url": "postgresql://user:motdepasse@hote/base"}  # fmt: skip
    clean = str(redact_processor(None, "", event))
    assert SECRET not in clean and "abcdefghijkl" not in clean and "motdepasse" not in clean and "3" in clean
