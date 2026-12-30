"""Le modèle du PC, joint par le compagnon Windows sans ouvrir de port."""

import asyncio
from contextlib import aclosing

import httpx
import pytest
from sqlalchemy import select

from app.core.redis import get_redis
from app.database.session import session_maker
from app.models import ModelEntry
from app.providers import ollama, pc_link
from app.router.registry import refresh_registry
from tests.conftest import event
from tests.upstream import LOCAL

ENTRY = "/api/v1/pc/link"


class Companion:
    """Fait ce que fait le compagnon : reçoit les demandes et poste les réponses d'Ollama par morceaux."""

    def __init__(self, client, upstream):
        self.client, self.upstream = client, upstream
        self.paths, self.cancelled, self.hold = [], [], False
        self.ready = asyncio.Event()

    async def run(self):
        async with aclosing(pc_link.serve(self.client.user_id)) as events:
            async for name, data in events:
                if name == "ready":
                    self.ready.set()
                elif name == "cancel":
                    self.cancelled.append(data["id"])
                elif name == "job":
                    await self.reply(data)

    async def reply(self, job):
        self.paths.append(job["path"])
        if self.hold and job["path"] == "/api/chat":
            return
        request = httpx.Request(job["method"], "http://127.0.0.1:11434" + job["path"], content=job["body"].encode())
        r = self.upstream.handle(request)
        text = (await r.aread()).decode()
        half = len(text) // 2
        for part in ({"status": r.status_code, "text": text[:half]}, {"text": text[half:]}, {"end": True}):
            await self.client.post(f"{ENTRY}/{job['id']}", json=part)


@pytest.fixture
async def companion(alice, upstream, settings, monkeypatch):
    settings(ollama_base_url=None, local_first=True)
    monkeypatch.setattr(pc_link, "WAIT_SECONDS", 1)
    upstream.local = LOCAL
    async with session_maker()() as db:
        await refresh_registry(db)
    c = Companion(alice, upstream)
    c.task = asyncio.create_task(c.run())
    await c.ready.wait()
    yield c
    c.task.cancel()
    await asyncio.gather(c.task, return_exceptions=True)


async def leave(companion):
    companion.task.cancel()
    await asyncio.gather(companion.task, return_exceptions=True)


async def test_the_pc_answers_through_its_companion(companion, alice):
    c = await alice.conversation()
    events = await alice.say(c["id"], "Raconte une blague")
    assert event(events, "done")["meta"]["routing"]["is_local"]
    assert {"/api/version", "/api/tags", "/api/show", "/api/chat"} <= set(companion.paths)
    assert (await alice.get("/api/v1/privacy/status")).json()["local"]["ready"]


async def test_a_closed_companion_is_noticed_and_nothing_leaves_the_pc(companion, alice):
    c = await alice.conversation()
    await alice.say(c["id"], "Raconte une blague")
    await leave(companion)
    assert await pc_link.present() is None
    ollama.forget(pc_link.URL)
    error = event(await alice.say(c["id"], "Et maintenant ?", from_pc=True), "error")
    assert error["code"] == "accord_en_ligne"
    # Depuis Android, le service en ligne prend le relais.
    assert not event(await alice.say(c["id"], "Et là ?"), "done")["meta"]["routing"]["is_local"]


async def test_the_pc_stops_when_the_answer_is_dropped(companion):
    companion.hold = True
    async with pc_link.client(30).stream("POST", pc_link.URL + "/api/version", content="{}") as r:
        assert r.status_code == 200  # abandonnée avant la fin
    with pytest.raises(TimeoutError):
        async with asyncio.timeout(1.5):
            await pc_link.client(30).post(pc_link.URL + "/api/chat", content="{}")
    await asyncio.sleep(0.5)
    assert len(companion.cancelled) == 2
    with pytest.raises(httpx.ReadTimeout):
        await pc_link.client(30).post(pc_link.URL + "/api/chat", content="{}", timeout=1)


async def test_only_the_administrator_and_only_awaited_answers(companion, alice, bob):
    job = "a" * 32
    assert (await bob.post(ENTRY)).status_code == 403
    assert (await bob.post(f"{ENTRY}/{job}", json={"text": "x"})).status_code == 403
    assert (await alice.post(f"{ENTRY}/{job}", json={"text": "x"})).status_code == 404
    await get_redis().set(pc_link._owner(job), str(bob.user_id))
    assert (await alice.post(f"{ENTRY}/{job}", json={"text": "x"})).status_code == 404


async def test_the_last_companion_wins_and_a_renewal_loses_nothing(alice, monkeypatch):
    monkeypatch.setattr(pc_link, "WAIT_SECONDS", 1)
    first, second = pc_link.serve(alice.user_id), pc_link.serve(alice.user_id)
    assert (await anext(first))[0] == "ready"
    await pc_link._push(await pc_link.present(), {"event": "job", "id": "x"})
    assert (await anext(second))[0] == "ready"
    assert await anext(second) == ("job", {"id": "x"})
    assert (await anext(first))[0] == "replaced"
    await first.aclose()
    assert await pc_link.present()  # l'ancien n'efface pas la présence du nouveau
    await second.aclose()
    assert await pc_link.present() is None


async def test_the_link_opens_as_a_stream_and_finds_the_models(alice, upstream, settings, monkeypatch):
    settings(ollama_base_url=None)
    monkeypatch.setattr(pc_link, "WAIT_SECONDS", 1)
    monkeypatch.setattr(pc_link, "RENEW_SECONDS", 3)
    upstream.local = LOCAL
    # Le client de test rend le flux d'un bloc : les demandes sont donc relevées ici.
    fake = Companion(alice, upstream)
    push = pc_link._push

    async def relay(link, job):
        await push(link, job)
        if job["event"] == "job":
            await fake.reply(job)

    monkeypatch.setattr(pc_link, "_push", relay)
    r = await alice.post(ENTRY)
    assert r.status_code == 200 and "event: ready" in r.text and "event: renew" in r.text
    async with session_maker()() as db:
        assert (await db.scalar(select(ModelEntry.model_id).where(ModelEntry.is_local))) == "llama-local:8b"
