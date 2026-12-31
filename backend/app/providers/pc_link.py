"""Lien vers le modèle du PC, tenu par le compagnon Windows.

Le PC n'ouvre aucun port : son compagnon garde une connexion vers le serveur, y reçoit les demandes et renvoie les réponses.
Redis fait passer les deux entre le serveur et le worker. Contrairement à la file de tâches, du contenu y transite donc :
il est retiré dès sa lecture, et expire en deux minutes.
"""

import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
from redis.exceptions import RedisError

from app.core.errors import NotFound
from app.core.redis import get_redis
from app.services.sse import SseEvent

URL = "http://pc.aira"  # jamais résolu : `Transport` porte ces demandes
PRESENT = "aira:pc:present"  # « utilisateur:lien » du compagnon connecté
PRESENT_SECONDS, KEPT_SECONDS, WAIT_SECONDS = 40, 120, 5
RENEW_SECONDS = 600  # la session du compagnon est vérifiée de nouveau à chaque reprise
_client: httpx.AsyncClient | None = None


def _jobs(link: str) -> str:
    return f"aira:pc:jobs:{link}"


def _out(job: str) -> str:
    return f"aira:pc:out:{job}"


def _owner(job: str) -> str:
    return f"aira:pc:owner:{job}"


async def present() -> str | None:
    try:
        link = await get_redis().get(PRESENT)
    except (RedisError, OSError):
        return None
    return str(link) if link else None


async def serve(user_id: uuid.UUID) -> AsyncIterator[SseEvent]:
    """Demandes à transmettre au compagnon. Le dernier connecté remplace le précédent."""
    r, mine = get_redis(), f"{user_id}:{uuid.uuid4().hex}"
    before = str(await r.set(PRESENT, mine, ex=PRESENT_SECONDS, get=True) or "")
    if before.startswith(f"{user_id}:") and await r.exists(_jobs(before)):
        await r.rename(_jobs(before), _jobs(mine))  # arrivées pendant la reprise
    renewed = False
    try:
        yield "ready", {}
        end = time.monotonic() + RENEW_SECONDS
        while time.monotonic() < end:
            item = await r.blpop([_jobs(mine)], timeout=WAIT_SECONDS)  # type: ignore[misc]
            if await r.get(PRESENT) not in (mine, None):
                yield "replaced", {}
                return
            await r.set(PRESENT, mine, ex=PRESENT_SECONDS)
            if item:
                job = json.loads(item[1])
                yield job.pop("event"), job
            else:
                yield "ping", {}
        renewed = True
        yield "renew", {}
    finally:
        if not renewed and await r.get(PRESENT) == mine:
            await r.delete(PRESENT)


async def answer(user_id: uuid.UUID, job: str, part: dict[str, Any]) -> None:
    r = get_redis()
    if await r.get(_owner(job)) != str(user_id):
        raise NotFound("Cette demande n'attend plus de réponse.")
    async with r.pipeline(transaction=True) as pipe:
        pipe.rpush(_out(job), json.dumps(part))
        pipe.expire(_out(job), KEPT_SECONDS)
        await pipe.execute()


async def _push(link: str, job: dict[str, Any]) -> None:
    async with get_redis().pipeline(transaction=True) as pipe:
        pipe.rpush(_jobs(link), json.dumps(job))
        pipe.expire(_jobs(link), PRESENT_SECONDS)
        await pipe.execute()


async def _drop(job: str) -> None:
    """La réponse n'intéresse plus personne : le PC arrête de calculer."""
    try:
        await get_redis().delete(_owner(job), _out(job))
        if link := await present():
            await _push(link, {"event": "cancel", "id": job})
    except (RedisError, OSError):
        pass


async def _next(job: str, patience: float | None) -> dict[str, Any]:
    r = get_redis()
    end = time.monotonic() + patience if patience else None
    absent = 0
    while True:
        try:
            # Entier : Redis arrondirait une attente trop courte à « sans fin ».
            item = await r.blpop([_out(job)], timeout=2)  # type: ignore[misc]
            await r.expire(_owner(job), KEPT_SECONDS)
        except (RedisError, OSError) as exc:
            raise httpx.ReadError("Le lien avec le PC est coupé.") from exc
        if item:
            return json.loads(item[1])
        absent = 0 if await present() else absent + 1
        if absent > 2:  # une reprise du lien laisse un court vide
            raise httpx.ReadError("Le PC s'est déconnecté.")
        if end and time.monotonic() > end:
            raise httpx.ReadTimeout("Le PC ne répond plus.")


class _Body(httpx.AsyncByteStream):
    def __init__(self, job: str, first: dict[str, Any], patience: float | None):
        self.job, self.part, self.patience, self.done = job, first, patience, False

    async def __aiter__(self) -> AsyncIterator[bytes]:
        while True:
            if self.part.get("text"):
                yield self.part["text"].encode()
            if self.part.get("error"):
                self.done = True
                raise httpx.ReadError("Le modèle du PC s'est arrêté.")
            if self.part.get("end"):
                self.done = True
                return
            self.part = await _next(self.job, self.patience)

    async def aclose(self) -> None:
        if not self.done:
            self.done = True
            await _drop(self.job)


class Transport(httpx.AsyncBaseTransport):
    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        link = await present()
        if link is None:
            raise httpx.ConnectError("Le compagnon Windows n'est pas connecté.")
        job, patience = uuid.uuid4().hex, request.extensions.get("timeout", {}).get("read")
        body = (await request.aread()).decode()
        try:
            await get_redis().set(_owner(job), link.split(":")[0], ex=KEPT_SECONDS)
            await _push(link, {"event": "job", "id": job, "method": request.method, "path": request.url.path, "body": body})
            first = await _next(job, patience)
        except (RedisError, OSError) as exc:
            raise httpx.ConnectError("Le lien avec le PC est coupé.") from exc
        except (asyncio.CancelledError, httpx.HTTPError):
            await _drop(job)
            raise
        return httpx.Response(first.get("status") or 502, stream=_Body(job, first, patience))


def client(timeout: float) -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(transport=Transport(), timeout=timeout)
    return _client
