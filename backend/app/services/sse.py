"""Flux d'événements : annulation immédiate à la déconnexion et signaux de maintien."""

import asyncio
import json
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import aclosing
from typing import Any

from fastapi.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from app.core.errors import NexusError
from app.core.logging import error_info, log

SseEvent = tuple[str, dict[str, Any]]


def encode(event: str, data: dict[str, Any], event_id: str | None = None) -> str:
    head = f"id: {event_id}\n" if event_id else ""
    return f"{head}event: {event}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n"


def error_event(exc: BaseException) -> SseEvent:
    if isinstance(exc, NexusError):
        return "error", {"code": exc.code, "message": exc.message, "details": exc.details}
    log.error("flux_en_echec", **error_info(exc))
    return "error", {"code": "erreur_interne", "message": "Une erreur interne est survenue.", "details": {}}


async def _pump(source: AsyncIterator[SseEvent]) -> AsyncGenerator[str]:
    queue: asyncio.Queue[SseEvent | None] = asyncio.Queue(maxsize=256)

    async def produce() -> None:
        try:
            async with aclosing(source) as events:  # type: ignore[type-var]
                async for item in events:
                    await queue.put(item)
        except asyncio.CancelledError:
            raise
        except BaseException as exc:
            await queue.put(error_event(exc))
        await queue.put(None)

    producer = asyncio.create_task(produce())
    try:
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=10)
            except TimeoutError:
                yield ": maintien\n\n"
                continue
            if item is None:
                return
            yield encode(*item)
    finally:
        producer.cancel()


class SseResponse(StreamingResponse):
    """Écoute la déconnexion du client pour couper aussitôt la génération, donc la dépense."""

    def __init__(self, content: AsyncGenerator[str]):
        self.source = content
        super().__init__(
            content,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def disconnected() -> None:
            while (await receive())["type"] != "http.disconnect":
                pass

        stream = asyncio.create_task(self.stream_response(send))
        listener = asyncio.create_task(disconnected())
        try:
            await asyncio.wait({stream, listener}, return_when=asyncio.FIRST_COMPLETED)
        finally:
            listener.cancel()
            if not stream.done():
                stream.cancel()
            await asyncio.gather(stream, listener, return_exceptions=True)
            await self.source.aclose()
        if not stream.cancelled() and (exc := stream.exception()) and not isinstance(exc, OSError):
            raise exc


def sse_response(source: AsyncIterator[SseEvent]) -> SseResponse:
    return SseResponse(_pump(source))
