import uuid
from typing import Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select

from app.api.deps import AdminUser, CurrentUser, Db, auth_limit
from app.api.serialize import pick
from app.auth import service
from app.core.config import get_settings
from app.core.errors import NotFound, OriaError, Unauthorized
from app.core.security import hash_password, verify_password
from app.models import AuditLog, AuthSession, User
from app.privacy.data import erase_account, export_account
from app.schemas.api import ConfirmIn, LinkIn, LoginIn, PasswordIn, RefreshIn, RegisterIn, SettingsPatch, UserPatch

router = APIRouter(tags=["comptes"])


@router.get("/auth/status")
async def status(db: Db) -> dict[str, bool]:
    """Indique à l'écran de connexion si une inscription est possible."""
    empty = not (await db.execute(select(func.count()).select_from(User))).scalar_one()
    return {"first_run": empty, "registration_open": empty or get_settings().allow_registration}


@router.post("/auth/register", status_code=201, dependencies=[Depends(auth_limit)])
async def register(body: RegisterIn, db: Db) -> dict[str, Any]:
    user = await service.register(db, body.email, body.password, body.display_name)
    return await service.open_session(db, user, body.device)


@router.post("/auth/login", dependencies=[Depends(auth_limit)])
async def login(body: LoginIn, db: Db) -> dict[str, Any]:
    return await service.open_session(db, await service.authenticate(db, body.email, body.password), body.device)


@router.post("/auth/link")
async def make_link(user: CurrentUser) -> dict[str, Any]:
    return {"code": await service.make_link(user.id), "expires_in": service.LINK_SECONDS}


@router.post("/auth/link/open", dependencies=[Depends(auth_limit)])
async def open_link(body: LinkIn, db: Db) -> dict[str, Any]:
    return await service.open_link(db, body.code, body.device)


@router.post("/auth/refresh")
async def refresh(body: RefreshIn, db: Db) -> dict[str, Any]:
    return await service.refresh(db, body.refresh_token)


@router.post("/auth/logout", status_code=204)
async def logout(user: CurrentUser, request: Request, db: Db) -> None:
    await service.revoke(db, user.id, request.state.session_id)
    await db.commit()


@router.get("/auth/sessions")
async def sessions(user: CurrentUser, request: Request, db: Db) -> list[dict[str, Any]]:
    q = select(AuthSession).where(
        AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None), AuthSession.expires_at > func.now()
    )
    rows = (await db.execute(q.order_by(AuthSession.last_used_at.desc()))).scalars()
    return [
        {**pick(s, "id", "device", "created_at", "last_used_at"), "current": s.id == request.state.session_id}
        for s in rows
    ]


@router.delete("/auth/sessions/{session_id}", status_code=204)
async def close_session(session_id: uuid.UUID, user: CurrentUser, db: Db) -> None:
    await service.revoke(db, user.id, session_id)
    await db.commit()


@router.get("/me")
async def me(user: CurrentUser) -> dict[str, Any]:
    return service.public_user(user)


@router.patch("/me")
async def update_me(body: SettingsPatch, user: CurrentUser, db: Db) -> dict[str, Any]:
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if (name := changes.pop("display_name", None)) is not None:
        user.display_name = name
    user.settings = {**user.settings, **changes}
    await db.commit()
    return service.public_user(user)


@router.post("/me/password", status_code=204, dependencies=[Depends(auth_limit)])
async def change_password(body: PasswordIn, user: CurrentUser, request: Request, db: Db) -> None:
    _check_password(user, body.current_password)
    user.password_hash = hash_password(body.new_password)
    # Les autres appareils doivent se reconnecter.
    await service.revoke(db, user.id, keep=request.state.session_id)
    db.add(AuditLog(user_id=user.id, action="mot_de_passe_modifie", data={}))
    await db.commit()


@router.get("/me/export")
async def export_me(user: CurrentUser, db: Db) -> dict[str, Any]:
    return await export_account(db, user)


@router.post("/me/delete", status_code=204, dependencies=[Depends(auth_limit)])
async def delete_me(body: ConfirmIn, user: CurrentUser, db: Db) -> None:
    _check_password(user, body.password)
    if user.role == "admin":
        others = await db.execute(select(func.count()).where(User.id != user.id))
        admins = await db.execute(select(func.count()).where(User.id != user.id, User.role == "admin"))
        if others.scalar_one() and not admins.scalar_one():
            raise OriaError("Nomme d'abord un autre administrateur.", code="dernier_administrateur")
    await erase_account(db, user)


def _check_password(user: User, password: str) -> None:
    if not verify_password(password, user.password_hash):
        raise Unauthorized("Mot de passe incorrect.", code="identifiants_invalides")


@router.get("/audit")
async def audit(user: CurrentUser, db: Db, limit: int = 100) -> list[dict[str, Any]]:
    q = select(AuditLog).where(AuditLog.user_id == user.id).order_by(AuditLog.id.desc()).limit(min(limit, 500))
    return [pick(a, "id", "action", "target", "outcome", "data", "created_at") for a in (await db.execute(q)).scalars()]


@router.get("/users")
async def users(_: AdminUser, db: Db) -> list[dict[str, Any]]:
    rows = (await db.execute(select(User).order_by(User.created_at))).scalars()
    return [pick(u, "id", "email", "display_name", "role", "is_active", "created_at") for u in rows]


@router.patch("/users/{user_id}")
async def patch_user(user_id: uuid.UUID, body: UserPatch, admin: AdminUser, db: Db) -> dict[str, Any]:
    if user_id == admin.id:
        raise OriaError("Tu ne peux pas modifier ton propre rôle ni te désactiver.")
    target = await db.get(User, user_id)
    if target is None:
        raise NotFound("Utilisateur introuvable.")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(target, k, v)
    if body.is_active is False:
        await service.revoke(db, target.id)
    db.add(AuditLog(user_id=admin.id, action="utilisateur_modifie", target=str(user_id), data={}))
    await db.commit()
    return pick(target, "id", "email", "display_name", "role", "is_active", "created_at")
