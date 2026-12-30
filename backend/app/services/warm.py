"""Prépare le modèle du PC avant la question : le charger et lui faire lire les consignes prend plus de vingt secondes."""

import json
import re
import uuid
from datetime import UTC, datetime

from redis.exceptions import RedisError

from app.core.logging import error_info, log
from app.core.redis import get_redis
from app.database.session import session_maker
from app.providers.base import ChatMessage, ChatRequest, ToolDefinition
from app.providers.ollama import KEEP_ALIVE_SECONDS, OllamaProvider
from app.providers.registry import get_providers
from app.router.registry import load_models

HOT = "aira:pc:hot"  # le modèle est chargé et connaît déjà les consignes
KEPT_SECONDS = 7 * 86400
_DATE = re.compile(r"Date du jour : \d{4}-\d\d-\d\d\.")


def _key(user_id: uuid.UUID) -> str:
    return f"aira:pc:prefix:{user_id}"


async def remember(user_id: uuid.UUID, model: str, prefix: str, tools: list[ToolDefinition]) -> None:
    """Garde les consignes communes à toutes les questions. Ni souvenir, ni conversation, ni document n'en fait partie."""
    value = {"model": model, "system": prefix, "tools": [[t.name, t.description, t.parameters] for t in tools]}
    try:
        await get_redis().set(_key(user_id), json.dumps(value), ex=KEPT_SECONDS)
        await get_redis().set(HOT, "1", ex=KEEP_ALIVE_SECONDS - 30)
    except (RedisError, OSError):
        pass


async def cold() -> None:
    try:
        await get_redis().delete(HOT)
    except (RedisError, OSError):
        pass


async def warm(user_id: uuid.UUID, *, again: bool = False) -> None:
    """`again` : un autre travail vient de prendre la place des consignes en mémoire."""
    try:
        async with session_maker()() as db:
            pc = (await get_providers(db)).get("ollama")
            local = [m.model_id for m in await load_models(db) if m.is_local]
        if not isinstance(pc, OllamaProvider) or not local or not await pc.awake():
            return
        r = get_redis()
        if not await r.set(HOT, "1", ex=KEEP_ALIVE_SECONDS - 30, nx=not again):
            return
        known = json.loads(await r.get(_key(user_id)) or "{}")
        try:
            if known.get("model") not in local:
                if len(local) == 1:  # aucune question encore posée : charger le modèle fait déjà gagner la moitié
                    await pc.load(local[0])
                return
            system = _DATE.sub(f"Date du jour : {datetime.now(UTC).date().isoformat()}.", known["system"])
            messages = [ChatMessage("system", system), ChatMessage("user", "Bonjour")]
            tools = [ToolDefinition(*t) for t in known["tools"]]
            async for _ in pc.stream_chat(ChatRequest(known["model"], messages, tools, 1, effort="none")):
                pass
        except BaseException:
            await cold()
            raise
    except Exception as exc:
        log.warning("prechauffage_impossible", **error_info(exc))
