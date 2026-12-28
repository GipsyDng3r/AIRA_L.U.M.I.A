"""Exécution des missions par le worker : reprise, suspension, annulation et bail."""

import asyncio
import uuid
from datetime import timedelta
from typing import Any

from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.types import Command
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool
from sqlalchemy import func, or_, select

from app.agents.graph import build_graph, status_table
from app.agents.runtime import LimitReached, MissionRuntime, utcnow
from app.core.config import get_settings
from app.core.errors import BudgetBlocked, OriaError
from app.core.logging import error_info, log
from app.database.session import session_maker
from app.models import Approval, Message, Mission
from app.tools.builtin import workspace_files

LEASE = timedelta(seconds=60)
_pool: AsyncConnectionPool[Any] | None = None


async def checkpointer() -> AsyncPostgresSaver:
    global _pool
    if _pool is None:
        _pool = AsyncConnectionPool(
            get_settings().psycopg_url, min_size=0, max_size=8, open=False,
            kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row},
        )  # fmt: skip
        await _pool.open()
    return AsyncPostgresSaver(_pool)


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


async def delete_state(mission_id: uuid.UUID) -> None:
    await (await checkpointer()).adelete_thread(str(mission_id))


async def claim(mission_id: uuid.UUID | None = None) -> uuid.UUID | None:
    """Réserve une mission. SKIP LOCKED garantit qu'un seul worker la prend."""
    async with session_maker()() as db, db.begin():
        q = select(Mission).where(
            or_(
                Mission.status == "queued",
                (Mission.status == "running") & (Mission.lease_until < func.now()),
            )
        )
        if mission_id:
            q = q.where(Mission.id == mission_id)
        m = (
            await db.execute(q.order_by(Mission.updated_at).limit(1).with_for_update(skip_locked=True))
        ).scalar_one_or_none()
        if m is None:
            return None
        m.status, m.lease_until = "running", utcnow() + LEASE
        return m.id


async def _control(mission_id: uuid.UUID) -> str:
    async with session_maker()() as db:
        value = await db.execute(select(Mission.control).where(Mission.id == mission_id))
        return value.scalar_one_or_none() or "cancel"  # mission supprimée : on arrête


async def run_mission(mission_id: uuid.UUID, poll: float = 1.0) -> str:
    async with session_maker()() as db:
        rt = MissionRuntime.of(await db.get_one(Mission, mission_id))
    work = asyncio.create_task(_drive(rt))

    async def watch() -> None:
        while True:
            await asyncio.sleep(poll)
            if await _control(mission_id) == "cancel":
                work.cancel()
                return
            await rt.update(lease_until=utcnow() + LEASE)

    watcher = asyncio.create_task(watch())
    values: dict[str, Any] = {}
    try:
        status, values = await work
    except asyncio.CancelledError:
        if await _control(mission_id) != "cancel":
            # Arrêt du worker : la mission repart de son dernier point enregistré.
            await rt.update(status="queued", lease_until=None, active_seconds=rt.active_seconds)
            raise
        status = "cancelled"
    except BudgetBlocked as exc:
        status, values = "paused", {"error": f"{exc.message} Augmente le budget puis reprends la mission."}
    except LimitReached as exc:
        status, values = "failed", {"error": exc.message}
    except OriaError as exc:
        status, values = "failed", {"error": exc.message}
    except Exception as exc:
        log.error("mission_en_echec", mission_id=str(mission_id), **error_info(exc))
        status, values = "failed", {"error": "Erreur interne pendant la mission."}
    finally:
        watcher.cancel()
    await _finish(rt, status, values)
    return status


async def _drive(rt: MissionRuntime) -> tuple[str, dict[str, Any]]:
    graph = build_graph(await checkpointer())
    config = {"configurable": {"thread_id": str(rt.mission_id)}, "recursion_limit": rt.limits["max_steps"] * 3 + 20}
    snapshot = await graph.aget_state(config)
    if snapshot.created_at is None:
        start: Any = {}
        await rt.emit("debut", "Mission lancée")
    else:
        start = Command(resume=True) if snapshot.interrupts else None
        await rt.emit("reprise", "Mission reprise")
    # « sync » : l'état est écrit avant l'étape suivante, condition d'une reprise fiable.
    async for chunk in graph.astream(start, config, context=rt, stream_mode="updates", durability="sync"):
        if "__interrupt__" in chunk:
            kind = chunk["__interrupt__"][0].value["kind"]
            return ("awaiting_plan" if kind == "plan" else "awaiting_approval"), {}
        if await _control(rt.mission_id) == "pause":
            return "paused", {}
    final = (await graph.aget_state(config)).values
    return "completed", {"report": final["report"], "plan": final["plan"]}


async def _finish(rt: MissionRuntime, status: str, values: dict[str, Any]) -> None:
    final = status in ("completed", "failed", "cancelled")
    async with session_maker()() as db, db.begin():
        m = await db.get(Mission, rt.mission_id, with_for_update=True)
        if m is None:
            return
        if status == "failed" and m.plan and any(t["status"] in ("done", "unverified") for t in m.plan):
            # Ce qui a été obtenu avant l'échec reste consultable.
            snapshot = await build_graph(await checkpointer()).aget_state(
                {"configurable": {"thread_id": str(rt.mission_id)}}
            )
            results = snapshot.values.get("results", {})
            titles = {t["id"]: t["title"] for t in m.plan}
            parts = [f"## {titles.get(k, k)}\n{r['output']}" for k, r in results.items()]
            values["report"] = "**Rapport partiel : la mission n'est pas allée à son terme.**\n\n" + "\n\n".join(
                parts
            ) + status_table(snapshot.values.get("plan", m.plan))  # fmt: skip
        for k, v in values.items():
            setattr(m, k, v)
        if status != "paused" and not values.get("error"):
            m.error = ""
        # Une décision arrivée pendant que le worker s'arrêtait ne doit pas être perdue.
        if status in ("awaiting_plan", "awaiting_approval"):
            pending = select(func.count()).where(Approval.mission_id == m.id, Approval.status == "pending")
            if not (await db.execute(pending)).scalar_one():
                status = "queued"
        m.status, m.control, m.lease_until = status, "none", None
        m.steps, m.model_calls, m.active_seconds = rt.steps, rt.model_calls, rt.active_seconds
        m.current_agent = None
        m.finished_at = utcnow() if final else None
        if final and m.conversation_id:
            text = m.report if status == "completed" else (m.report or m.error or "Mission annulée.")
            root = get_settings().data_dir / "workspaces" / str(m.id)
            files = [
                {"id": f"{m.id}/{n}", "mission_id": str(m.id), "path": n, "name": p.name, "kind": "file",
                 "size": p.stat().st_size}
                for n, p in list(workspace_files(root).items())[:20]
            ]  # fmt: skip
            db.add(
                Message(
                    conversation_id=m.conversation_id, role="assistant", content=text, attachments=files,
                    status="complete" if status == "completed" else "error",
                    meta={"mission_id": str(m.id), "mission_status": status},
                )
            )  # fmt: skip
    labels = {
        "completed": "Mission terminée", "failed": "Mission en échec", "cancelled": "Mission annulée",
        "paused": "Mission suspendue", "awaiting_plan": "En attente de validation du plan",
        "awaiting_approval": "En attente d'une validation", "queued": "Validation reçue",
    }  # fmt: skip
    await rt.emit("etat", labels[status], status=status, error=values.get("error"))
    if final:
        await delete_state(rt.mission_id)
