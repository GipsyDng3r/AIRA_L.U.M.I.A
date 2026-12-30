"""Authentification, rôles et limites de débit appliqués aux routes."""

import time
from collections import defaultdict
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from redis.exceptions import RedisError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import Forbidden, RateLimited, Unauthorized
from app.core.redis import hit_rate_limit
from app.core.security import decode_access_token
from app.database.session import get_db
from app.models import AuthSession, User

Db = Annotated[AsyncSession, Depends(get_db)]
_bearer = HTTPBearer(auto_error=False)
_local_hits: dict[str, list[float]] = defaultdict(list)


async def limit(key: str, maximum: int) -> None:
    try:
        exceeded = await hit_rate_limit(key, maximum)
    except (RedisError, OSError):
        # Redis en panne : la limite reste appliquée, par processus.
        now = time.monotonic()
        if len(_local_hits) > 10_000:
            _local_hits.clear()
        hits = [t for t in _local_hits[key] if now - t < 60] + [now]
        _local_hits[key] = hits
        exceeded = len(hits) > maximum
    if exceeded:
        raise RateLimited("Trop de requêtes. Réessaie dans une minute.")


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "inconnu"


async def auth_limit(request: Request) -> None:
    await limit(f"auth:{client_ip(request)}", get_settings().auth_rate_limit_per_minute)


async def _identify(
    request: Request, db: Db, creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]
) -> User:
    if creds is None:
        raise Unauthorized("Authentification requise.")
    user_id, session_id = decode_access_token(creds.credentials)
    row = (
        await db.execute(
            select(User, AuthSession)
            .join(AuthSession, AuthSession.user_id == User.id)
            .where(User.id == user_id, AuthSession.id == session_id, AuthSession.revoked_at.is_(None))
        )
    ).one_or_none()
    if row is None or not row[0].is_active:
        raise Unauthorized("Session révoquée ou compte désactivé.")
    request.state.session_id = session_id
    return row[0]


async def current_user(user: Annotated[User, Depends(_identify)]) -> User:
    await limit(f"user:{user.id}", get_settings().rate_limit_per_minute)
    return user


CurrentUser = Annotated[User, Depends(current_user)]


async def admin_user(user: CurrentUser) -> User:
    if user.role != "admin":
        raise Forbidden("Réservé à l'administrateur.")
    return user


AdminUser = Annotated[User, Depends(admin_user)]


async def link_admin(user: Annotated[User, Depends(_identify)]) -> User:
    """Administrateur, sans limite par minute : le lien du PC envoie ses réponses par petits morceaux."""
    return await admin_user(user)
