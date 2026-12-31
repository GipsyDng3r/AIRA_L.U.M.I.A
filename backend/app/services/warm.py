"""Prépare le modèle du PC avant la question : le charger et lui faire lire les consignes prend plus de vingt secondes."""

import asyncio
import hashlib
import json
import re
import uuid
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

from redis.exceptions import RedisError

from app.core.config import get_settings
from app.core.logging import error_info, log
from app.core.redis import get_redis
from app.database.session import session_maker
from app.providers.base import ChatMessage, ChatRequest, Provider, ProviderError, ToolDefinition
from app.providers.ollama import KEEP_ALIVE_SECONDS, OllamaProvider
from app.providers.registry import get_providers
from app.router.registry import load_models

HOT = "aira:pc:hot"  # le modèle est chargé et connaît déjà les consignes : « pc » ou « web »
HOT_SECONDS = KEEP_ALIVE_SECONDS - 30
SETTLED = 120  # secondes sans question depuis l'autre appareil avant de lui reprendre la place
KEPT_SECONDS = 7 * 86400
READ_SECONDS = 60
# Le modèle du PC ne sait revenir en arrière qu'à 1 000 tokens de la fin, environ. Si ce qui change à chaque question est
# plus long, il doit avoir lu les consignes communes à part, sinon la question suivante lui fait tout relire.
LONG_REST = 3000  # caractères
_DATE = re.compile(r"Date du jour : \d{4}-\d\d-\d\d\.")


def place(on_pc: bool) -> str:
    """Le compagnon a des outils que le site et Android n'ont pas : les consignes à lire diffèrent."""
    return "pc" if on_pc else "web"


def _key(user_id: uuid.UUID, where: str = "pc") -> str:
    return f"aira:pc:prefix:{user_id}" + ("" if where == "pc" else f":{where}")


async def ready(where: str) -> bool:
    try:
        return bool(await get_redis().get(HOT) == where)
    except (RedisError, OSError):
        return False


@lru_cache
def _build() -> str:
    """Empreinte du code : après une mise à jour, les consignes gardées sur le disque ne valent plus rien."""
    digest = hashlib.sha256()
    for file in sorted(Path(__file__).parents[1].rglob("*.py")):
        digest.update(file.read_bytes())
    return digest.hexdigest()[:16]


def _file(user_id: uuid.UUID, where: str) -> Path:
    return get_settings().data_dir / "consignes" / f"{user_id}-{where}.json"


def _write(path: Path, value: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh = path.with_suffix(f".{uuid.uuid4().hex}")
    fresh.write_text(json.dumps({"build": _build(), "value": value}), encoding="utf-8")
    fresh.replace(path)


def _read_file(path: Path) -> str:
    kept = json.loads(path.read_text(encoding="utf-8"))
    return str(kept["value"]) if kept["build"] == _build() else ""


async def remember(user_id: uuid.UUID, model: str, prefix: str, tools: list[ToolDefinition], where: str = "pc") -> bool:
    """Garde les consignes communes à toutes les questions. Ni souvenir, ni conversation, ni document n'en fait partie.

    Vrai si le modèle ne les a pas encore lues."""
    value = json.dumps(
        {"model": model, "system": prefix, "tools": [[t.name, t.description, t.parameters] for t in tools]}
    )
    try:
        r = get_redis()
        known, hot = await r.get(_key(user_id, where)), await r.get(HOT)
        await r.set(_key(user_id, where), value, ex=KEPT_SECONDS)
        await r.set(HOT, where, ex=HOT_SECONDS)
        if known != value:  # Redis est vidé à chaque redémarrage du serveur
            await asyncio.to_thread(_write, _file(user_id, where), value)
        return known is None or hot != where
    except (RedisError, OSError):
        return False


async def _read(pc: Provider, known: dict[str, Any]) -> None:
    system = _DATE.sub(f"Date du jour : {datetime.now(UTC).date().isoformat()}.", known["system"])
    messages = [ChatMessage("system", system), ChatMessage("user", "Bonjour")]
    tools = [ToolDefinition(*t) for t in known["tools"]]
    async for _ in pc.stream_chat(ChatRequest(known["model"], messages, tools, 1, effort="none")):
        pass


async def read(pc: Provider, model: str, prefix: str, tools: list[ToolDefinition]) -> None:
    """Fait lire les consignes communes à part, juste avant une question."""
    known = {"model": model, "system": prefix, "tools": [[t.name, t.description, t.parameters] for t in tools]}
    try:
        async with asyncio.timeout(READ_SECONDS):
            await _read(pc, known)
    except (TimeoutError, ProviderError):
        pass  # la question elle-même dira ce qui ne va pas


async def cold() -> None:
    try:
        await get_redis().delete(HOT)
    except (RedisError, OSError):
        pass


async def warm(user_id: uuid.UUID, where: str = "", *, again: bool = False) -> None:
    """`again` : un autre travail vient de prendre la place des consignes en mémoire.

    Sans `where`, le dernier appareil utilisé."""
    try:
        async with session_maker()() as db:
            pc = (await get_providers(db)).get("ollama")
            local = [m.model_id for m in await load_models(db) if m.is_local]
        if not isinstance(pc, OllamaProvider) or not local or not await pc.awake():
            return
        r = get_redis()
        last = await r.get(HOT)
        where = where or str(last or "pc")
        if last and last != where and not again and await r.ttl(HOT) > HOT_SECONDS - SETTLED:
            return  # une discussion est en cours sur l'autre appareil
        if not await r.set(HOT, where, ex=HOT_SECONDS, nx=not again and last in (None, where)):
            return
        kept = await r.get(_key(user_id, where))
        if not kept:
            try:
                kept = await asyncio.to_thread(_read_file, _file(user_id, where))
            except (OSError, ValueError, KeyError, TypeError):
                kept = ""
            if kept:
                await r.set(_key(user_id, where), kept, ex=KEPT_SECONDS)
        known = json.loads(kept or "{}")
        try:
            if known.get("model") not in local:
                if len(local) == 1:  # aucune question encore posée : charger le modèle fait déjà gagner la moitié
                    await pc.load(local[0])
                return
            await _read(pc, known)
        except BaseException:
            await cold()
            raise
    except Exception as exc:
        log.warning("prechauffage_impossible", **error_info(exc))
