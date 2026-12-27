"""Tâches courtes qui doivent aboutir même si la requête d'origine est interrompue."""

import asyncio
from collections.abc import Coroutine
from typing import Any

from app.core.logging import error_info, log

_tasks: set[asyncio.Task[Any]] = set()


def spawn(coro: Coroutine[Any, Any, Any]) -> asyncio.Task[Any]:
    task = asyncio.create_task(coro)
    _tasks.add(task)

    def done(t: asyncio.Task[Any]) -> None:
        _tasks.discard(t)
        if not t.cancelled() and (exc := t.exception()):
            log.error("tache_de_fond_en_echec", **error_info(exc))

    task.add_done_callback(done)
    return task


async def drain() -> None:
    while _tasks:
        await asyncio.gather(*list(_tasks), return_exceptions=True)
