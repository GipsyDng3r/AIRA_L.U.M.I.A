"""Comptes et sessions. Jetons de renouvellement à usage unique avec détection de réutilisation."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.core.config import get_settings
from app.core.errors import AiraError, Conflict, Forbidden, Unauthorized
from app.core.redis import get_redis
from app.models import AuditLog, AuthSession, User

# Deux onglets peuvent renouveler en même temps : ce délai évite de les prendre pour un vol.
REUSE_GRACE = timedelta(seconds=15)
LINK_SECONDS = 60


async def register(db: AsyncSession, email: str, password: str, display_name: str) -> User:
    # Verrou : deux inscriptions simultanées ne peuvent pas créer deux « premiers » administrateurs.
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended('registration', 0))"))
    first = not (await db.execute(select(func.count()).select_from(User))).scalar_one()
    if not first and not get_settings().allow_registration:
        raise Forbidden("Les inscriptions sont fermées.", code="inscriptions_fermees")
    email = email.strip().lower()
    if (await db.execute(select(User.id).where(User.email == email))).scalar_one_or_none():
        raise Conflict("Un compte existe déjà avec cette adresse.")
    user = User(
        id=uuid.uuid4(), email=email, password_hash=security.hash_password(password),
        display_name=display_name or email.split("@")[0], role="admin" if first else "user", settings={},
        is_active=True,
    )  # fmt: skip
    db.add(user)
    await db.flush()
    return user


async def authenticate(db: AsyncSession, email: str, password: str) -> User:
    user = (await db.execute(select(User).where(User.email == email.strip().lower()))).scalar_one_or_none()
    valid = security.verify_password(password, user.password_hash if user else security.DUMMY_HASH)
    if not user or not valid or not user.is_active:
        raise Unauthorized("Adresse ou mot de passe incorrect.", code="identifiants_invalides")
    return user


def _tokens(user: User, session: AuthSession, refresh: str) -> dict[str, Any]:
    access, ttl = security.create_access_token(user.id, session.id)
    return {"access_token": access, "expires_in": ttl, "refresh_token": refresh, "user": public_user(user)}


async def open_session(db: AsyncSession, user: User, device: str) -> dict[str, Any]:
    token, digest = security.new_refresh_token()
    session = AuthSession(
        id=uuid.uuid4(), user_id=user.id, token_hash=digest, device=device,
        expires_at=datetime.now(UTC) + timedelta(days=get_settings().refresh_token_days),
    )  # fmt: skip
    db.add(session)
    db.add(AuditLog(user_id=user.id, action="connexion", target=device, data={}))
    await db.commit()
    return _tokens(user, session, token)


async def make_link(user_id: uuid.UUID) -> str:
    """Code à usage unique, valable une minute : une application déjà connectée ouvre le site sans jeton dans l'adresse."""
    code, digest = security.new_refresh_token()
    await get_redis().set(f"aira:link:{digest}", str(user_id), ex=LINK_SECONDS)
    return code


async def open_link(db: AsyncSession, code: str, device: str) -> dict[str, Any]:
    user_id = await get_redis().getdel(f"aira:link:{security.hash_token(code)}")
    user = await db.get(User, uuid.UUID(str(user_id))) if user_id else None
    if user is None or not user.is_active:
        raise Unauthorized("Ce lien a expiré ou a déjà servi.", code="lien_expire")
    return await open_session(db, user, device)


async def refresh(db: AsyncSession, token: str) -> dict[str, Any]:
    digest = security.hash_token(token)
    session = (
        await db.execute(
            select(AuthSession)
            .where(or_(AuthSession.token_hash == digest, AuthSession.previous_hash == digest))
            .with_for_update()
        )
    ).scalar_one_or_none()
    now = datetime.now(UTC)
    if session is None or session.revoked_at or session.expires_at < now:
        raise Unauthorized("Session expirée.", code="session_expiree")
    if session.token_hash != digest:
        if now - session.last_used_at < REUSE_GRACE:
            raise AiraError("Jeton déjà renouvelé par un autre onglet.", code="renouvellement_concurrent")
        session.revoked_at = now
        db.add(AuditLog(user_id=session.user_id, action="jeton_reutilise", outcome="bloque", data={}))
        await db.commit()
        raise Unauthorized("Session révoquée par sécurité.", code="session_revoquee")
    user = await db.get_one(User, session.user_id)
    if not user.is_active:
        raise Unauthorized("Compte désactivé.")
    new, new_digest = security.new_refresh_token()
    session.previous_hash, session.token_hash, session.last_used_at = digest, new_digest, now
    session.expires_at = now + timedelta(days=get_settings().refresh_token_days)
    await db.commit()
    return _tokens(user, session, new)


async def revoke(
    db: AsyncSession, user_id: uuid.UUID, session_id: uuid.UUID | None = None, keep: uuid.UUID | None = None
) -> None:
    q = update(AuthSession).where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
    if session_id:
        q = q.where(AuthSession.id == session_id)
    if keep:
        q = q.where(AuthSession.id != keep)
    await db.execute(q.values(revoked_at=datetime.now(UTC)))


DEFAULT_SETTINGS: dict[str, Any] = {
    "default_privacy": "memory", "default_mode": "auto", "default_strategy": "balanced", "use_memory": True,
    "auto_memory": "off", "share_sensitive_memories": False, "retention_days": 0, "notifications": False,
    "prefer_local": True, "prefer_onemin": True, "simple_provider": "auto", "image_model": "auto", "city": "",
    "pc_provider": "none",
}  # fmt: skip


def public_user(u: User) -> dict[str, Any]:
    return {
        "id": str(u.id), "email": u.email, "display_name": u.display_name, "role": u.role, "is_active": u.is_active,
        "settings": {**DEFAULT_SETTINGS, **u.settings}, "created_at": u.created_at,
    }  # fmt: skip
