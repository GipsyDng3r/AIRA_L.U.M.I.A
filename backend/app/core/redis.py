"""Client Redis partagé : limites de débit, signaux de mission et file de tâches (identifiants seulement)."""

import json
from typing import Any

from redis.asyncio import Redis

from app.core.config import get_settings

_client: Redis | None = None
QUEUE = "nexus:jobs"


def get_redis() -> Redis:
    global _client
    if _client is None:
        _client = Redis.from_url(
            get_settings().redis_url.get_secret_value(), decode_responses=True, socket_connect_timeout=3,
            socket_timeout=15,  # doit dépasser l'attente de BLPOP dans le worker
        )
    return _client


async def close_redis() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


async def enqueue(kind: str, **ids: Any) -> None:
    """Ajoute une tâche. N'y placer que des identifiants, jamais de contenu."""
    await get_redis().rpush(QUEUE, json.dumps({"type": kind, **{k: str(v) for k, v in ids.items()}}))


async def hit_rate_limit(key: str, limit: int, window: int = 60) -> bool:
    """Fenêtre fixe. Renvoie True si la limite est dépassée."""
    r = get_redis()
    name = f"nexus:rl:{key}"
    async with r.pipeline(transaction=True) as pipe:
        pipe.incr(name)
        pipe.expire(name, window, nx=True)
        count, _ = await pipe.execute()
    return int(count) > limit
