"""Processus de fond : missions, résumés, souvenirs, registre et rétention.

PostgreSQL fait foi. Redis ne sert qu'à réveiller le worker plus vite.
"""

import asyncio
import json
import signal
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from redis.exceptions import RedisError

from app.agents.runner import claim, close_pool, run_mission
from app.billing.service import release_stale_reservations
from app.core import telemetry
from app.core.background import drain
from app.core.config import get_settings
from app.core.errors import NoModelAvailable
from app.core.logging import configure_logging, error_info, log
from app.core.redis import QUEUE, close_redis, get_redis
from app.database.session import dispose_engine, session_maker
from app.memory.service import extract_memories
from app.models import User
from app.privacy.data import apply_retention
from app.providers.registry import close_http_client
from app.router.registry import refresh_registry, registry_age_minutes
from app.services import warm
from app.services.chat import summarize


async def handle(job: dict[str, Any]) -> None:
    kind, item = job.get("type"), uuid.UUID(job["id"])
    if kind == "mission":
        if await claim(item):
            await run_mission(item)
    elif kind == "summarize":
        await summarize(item)
    elif kind == "extract_memories":
        async with session_maker()() as db:
            user = await db.get(User, uuid.UUID(job["user_id"]))
            # Le consentement est relu au moment d'agir : il a pu être retiré entre-temps.
            if user:
                try:
                    await extract_memories(db, item, user.settings.get("auto_memory", "off"))
                except NoModelAvailable as exc:
                    if exc.code != "pc_eteint":  # la mémoire attend le PC : la prochaine extraction relira ces messages
                        raise
                else:
                    if await get_redis().exists(warm.HOT):  # en pleine discussion
                        await warm.warm(user.id, again=True)
    else:
        log.warning("tache_inconnue", kind=str(kind))


async def consume(name: int) -> None:
    while True:
        try:
            item = await get_redis().blpop([QUEUE], timeout=5)  # type: ignore[misc]
            if item:
                await handle(json.loads(item[1]))
            elif found := await claim():
                await run_mission(found)
        except (RedisError, OSError) as exc:
            log.warning("redis_indisponible", worker=name, **error_info(exc))
            await asyncio.sleep(3)
            if found := await claim():
                await run_mission(found)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.error("tache_en_echec", worker=name, **error_info(exc))
            await asyncio.sleep(1)


_refreshed = False
_failures = 0
_retry_at = 0.0


async def refresh_if_stale() -> None:
    """Au démarrage aussi : une mise à jour d'Aira peut lire dans le catalogue ce que l'ancienne version ignorait."""
    global _refreshed, _failures, _retry_at
    async with session_maker()() as db:
        age = await registry_age_minutes(db)
        if time.monotonic() < _retry_at:
            return
        if not _refreshed or age is None or age >= get_settings().registry_refresh_minutes:
            report = await refresh_registry(db)
            causes = {k: v["cause"] for k, v in report.items() if v.get("cause")}
            # Une clé refusée ou un Ollama éteint ne se répare pas en insistant ; une panne réseau, souvent.
            missing = [k for k, c in causes.items() if k != "ollama" and not c.startswith("auth")]
            _refreshed, _failures = not missing, _failures + 1 if missing else 0
            _retry_at = time.monotonic() + min(60 * 2 ** (_failures - 1), 3600) if missing else 0.0
            log.info("registre_actualise", models={k: v["models"] for k, v in report.items()}, causes=causes)


async def housekeeping() -> None:
    async with session_maker()() as db:
        await release_stale_reservations(db)
        await db.commit()
        if removed := await apply_retention(db):
            log.info("retention_appliquee", conversations=removed)


async def every(seconds: float, job: Callable[[], Awaitable[None]]) -> None:
    while True:
        try:
            await job()
        except Exception as exc:
            log.error("tache_periodique_en_echec", job=job.__name__, **error_info(exc))
        await asyncio.sleep(seconds)


async def main() -> None:
    s = get_settings()
    configure_logging(s.log_level)
    log.info("worker_demarre", concurrency=s.worker_concurrency)
    tasks = [asyncio.create_task(consume(i)) for i in range(s.worker_concurrency)]
    tasks += [asyncio.create_task(every(60, refresh_if_stale)), asyncio.create_task(every(3600, housekeeping))]
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)
    await stop.wait()
    for t in tasks:
        t.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    await drain()
    telemetry.flush()
    await close_http_client()
    await close_pool()
    await close_redis()
    await dispose_engine()


if __name__ == "__main__":
    asyncio.run(main())
