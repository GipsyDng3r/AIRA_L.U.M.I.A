import asyncio
import uuid
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import APIRouter, Header
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.graph import AGENTS
from app.api import serialize as ser
from app.api.conversations import check_project, owned
from app.api.deps import CurrentUser, Db
from app.billing.service import spent
from app.core.config import get_settings
from app.core.errors import Conflict, NexusError, NotFound
from app.core.redis import enqueue
from app.database.session import session_maker
from app.models import Approval, AuditLog, Message, Mission, MissionEvent
from app.privacy.data import delete_mission
from app.schemas.api import DecisionIn, MissionIn, MissionPatch
from app.services.sse import SseResponse, encode
from app.tools.builtin import BUILTIN, inside, workspace_files

router = APIRouter(tags=["missions"])
FINAL = ("completed", "failed", "cancelled")
WAITING = ("awaiting_plan", "awaiting_approval")


async def full(db: AsyncSession, m: Mission) -> dict[str, Any]:
    return ser.mission(m, float(await spent(db, m.user_id, mission_id=m.id)))


@router.get("/agents")
async def agents(user: CurrentUser, db: Db) -> list[dict[str, Any]]:
    rows = await db.execute(
        select(Mission.current_agent, func.count())
        .where(Mission.user_id == user.id, Mission.status == "running", Mission.current_agent.is_not(None))
        .group_by(Mission.current_agent)
    )
    active = {r[0]: r[1] for r in rows}
    return [
        {
            "id": k, "label": a["label"], "description": a["description"], "active": active.get(k, 0),
            "tools": [{"name": t.name, "label": t.label, "risk": t.risk, "unavailable": t.unavailable()}
                      for t in BUILTIN.values() if k in (t.agents or ())],
        }
        for k, a in AGENTS.items()
    ]  # fmt: skip


@router.get("/missions")
async def list_missions(user: CurrentUser, db: Db, limit: int = 50) -> list[dict[str, Any]]:
    q = select(Mission).where(Mission.user_id == user.id).order_by(Mission.created_at.desc()).limit(min(limit, 200))
    return [await full(db, m) for m in (await db.execute(q)).scalars().all()]


@router.post("/missions", status_code=201)
async def create_mission(body: MissionIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    await check_project(db, user.id, body.project_id)
    data = body.model_dump()
    data["title"] = data["title"] or " ".join(body.objective.split())[:120]
    m = Mission(id=uuid.uuid4(), user_id=user.id, **data)
    db.add(m)
    await db.commit()
    await enqueue("mission", id=m.id)
    await db.refresh(m)
    return await full(db, m)


@router.get("/missions/{mission_id}")
async def get_mission(mission_id: uuid.UUID, user: CurrentUser, db: Db) -> dict[str, Any]:
    m = await owned(db, Mission, user.id, mission_id, "Mission")
    q = select(Approval).where(Approval.mission_id == m.id).order_by(Approval.created_at)
    root = get_settings().data_dir / "workspaces" / str(m.id)
    files = await asyncio.to_thread(workspace_files, root) if root.is_dir() else {}
    return {
        **await full(db, m),
        "approvals": [ser.approval(a) for a in (await db.execute(q)).scalars()],
        "files": [{"path": n, "size": p.stat().st_size} for n, p in files.items()],
    }


@router.get("/missions/{mission_id}/files/{path:path}")
async def mission_file(mission_id: uuid.UUID, path: str, user: CurrentUser, db: Db) -> FileResponse:
    await owned(db, Mission, user.id, mission_id, "Mission")
    target = inside((get_settings().data_dir / "workspaces" / str(mission_id)).resolve(), path)
    if not target.is_file():
        raise NotFound("Fichier introuvable.")
    # Toujours en pièce jointe : un HTML produit par un agent ne doit pas s'exécuter sur l'origine de l'API.
    return FileResponse(target, media_type="application/octet-stream", filename=target.name)


@router.patch("/missions/{mission_id}")
async def patch_mission(mission_id: uuid.UUID, body: MissionPatch, user: CurrentUser, db: Db) -> dict[str, Any]:
    m = await owned(db, Mission, user.id, mission_id, "Mission")
    if m.status in FINAL or m.status == "running":
        raise Conflict("Suspends la mission avant de modifier ses limites.")
    if "budget_usd" in body.model_fields_set:
        m.budget_usd = body.budget_usd
    if body.limits:
        m.limits = body.limits.model_dump()
    await db.commit()
    await db.refresh(m)
    return await full(db, m)


async def _log(db: AsyncSession, m: Mission, kind: str, summary: str) -> None:
    db.add(MissionEvent(mission_id=m.id, kind=kind, agent="utilisateur", summary=summary, data={}))
    await db.commit()
    await db.refresh(m)


@router.post("/missions/{mission_id}/pause")
async def pause(mission_id: uuid.UUID, user: CurrentUser, db: Db) -> dict[str, Any]:
    m = await locked(db, user.id, mission_id)
    if m.status == "queued":
        m.status = "paused"
    elif m.status == "running":
        m.control = "pause"  # appliqué dès la fin de l'étape en cours
    else:
        raise Conflict("Cette mission n'est pas en cours.")
    await _log(db, m, "commande", "Suspension demandée")
    return await full(db, m)


@router.post("/missions/{mission_id}/resume")
async def resume(mission_id: uuid.UUID, user: CurrentUser, db: Db) -> dict[str, Any]:
    m = await locked(db, user.id, mission_id)
    if m.status == "running" and m.control == "pause":
        m.control = "none"
    elif m.status == "paused":
        m.status, m.error, m.control = "queued", "", "none"
    else:
        raise Conflict("Cette mission n'est pas suspendue.")
    await _log(db, m, "commande", "Reprise demandée")
    await enqueue("mission", id=m.id)
    return await full(db, m)


@router.post("/missions/{mission_id}/cancel")
async def cancel(mission_id: uuid.UUID, user: CurrentUser, db: Db) -> dict[str, Any]:
    m = await locked(db, user.id, mission_id)
    if m.status in FINAL:
        raise Conflict("Cette mission est déjà terminée.")
    if m.status == "running":
        m.control = "cancel"  # interrompt l'appel en cours en une seconde environ
    else:
        from app.agents.runner import delete_state

        m.status, m.finished_at = "cancelled", func.now()
        await delete_state(m.id)
        if m.conversation_id:
            db.add(Message(conversation_id=m.conversation_id, role="assistant", content="Mission annulée.",
                           status="error", meta={"mission_id": str(m.id), "mission_status": "cancelled"}))  # fmt: skip
    await _log(db, m, "commande", "Annulation demandée")
    return await full(db, m)


async def locked(db: AsyncSession, user_id: uuid.UUID, mission_id: uuid.UUID) -> Mission:
    m = (
        await db.execute(
            select(Mission).where(Mission.id == mission_id, Mission.user_id == user_id).with_for_update()
        )
    ).scalar_one_or_none()
    if m is None:
        raise NotFound("Mission introuvable.")
    return m


@router.delete("/missions/{mission_id}", status_code=204)
async def remove_mission(mission_id: uuid.UUID, user: CurrentUser, db: Db) -> None:
    await delete_mission(db, await owned(db, Mission, user.id, mission_id, "Mission"))


@router.get("/approvals")
async def approvals(user: CurrentUser, db: Db) -> list[dict[str, Any]]:
    q = (
        select(Approval, Mission.title)
        .join(Mission, Mission.id == Approval.mission_id)
        .where(Approval.user_id == user.id, Approval.status == "pending", Mission.status.not_in(FINAL))
    )
    return [{**ser.approval(a), "mission_title": t} for a, t in (await db.execute(q.order_by(Approval.created_at))).all()]


@router.post("/approvals/{approval_id}")
async def decide(approval_id: uuid.UUID, body: DecisionIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    found = await owned(db, Approval, user.id, approval_id, "Validation")
    # Même ordre de verrouillage que le worker (mission puis validation) : pas d'interblocage.
    m = await locked(db, user.id, found.mission_id)
    a = await db.get_one(Approval, approval_id, with_for_update=True, populate_existing=True)
    if a.status != "pending":
        raise Conflict("Cette demande a déjà reçu une réponse.")
    if m.status in FINAL:
        raise NexusError("La mission est terminée.")
    a.status, a.note, a.decided_at = "approved" if body.approve else "denied", body.note, func.now()
    if m.status in WAITING:
        m.status = "queued"
    db.add(AuditLog(user_id=user.id, action="validation", target=a.tool or a.kind, outcome=a.status, data={}))
    db.add(MissionEvent(mission_id=m.id, kind="decision", agent="utilisateur", data={"approval_id": str(a.id)},
                        summary="Accord donné" if body.approve else "Refus"))  # fmt: skip
    await db.commit()
    await enqueue("mission", id=m.id)
    await db.refresh(a)
    return ser.approval(a)


@router.get("/missions/{mission_id}/events")
async def events(
    mission_id: uuid.UUID, user: CurrentUser, db: Db, after: int = 0, last_event_id: int | None = Header(None)
) -> StreamingResponse:
    """Journal en direct. Après une coupure, le client reprend au dernier identifiant reçu."""
    await owned(db, Mission, user.id, mission_id, "Mission")
    start = max(after, last_event_id or 0)

    async def stream() -> AsyncGenerator[str]:
        cursor, state, idle = start, None, 0
        while True:
            async with session_maker()() as s:
                m = await s.get(Mission, mission_id)
                if m is None:
                    return
                q = select(MissionEvent).where(MissionEvent.mission_id == mission_id, MissionEvent.id > cursor)
                rows = list((await s.execute(q.order_by(MissionEvent.id).limit(200))).scalars())
                snapshot = await full(s, m)
            for e in rows:
                cursor = e.id
                yield encode("event", ser.event(e), str(e.id))
            key = (m.status, m.control, m.steps, m.current_agent, snapshot["spent_usd"])
            if key != state:
                state = key
                yield encode("mission", snapshot)
            if m.status in FINAL and not rows:
                yield encode("end", {})
                return
            idle = 0 if rows else idle + 1
            if idle and idle % 10 == 0:
                yield ": maintien\n\n"
            await asyncio.sleep(1)

    return SseResponse(stream())
