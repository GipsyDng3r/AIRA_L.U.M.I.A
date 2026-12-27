"""Export, effacement et rétention des données personnelles."""

import asyncio
import shutil
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.runner import delete_state
from app.api import serialize as ser
from app.auth.service import public_user
from app.core.config import get_settings
from app.core.errors import NexusError
from app.documents.service import image_path
from app.models import Conversation, Document, Memory, Message, Mission, Project, UsageRecord, User

ACTIVE = ("queued", "running")


async def export_account(db: AsyncSession, user: User) -> dict[str, Any]:
    async def rows(entity: Any) -> list[Any]:
        return list((await db.execute(select(entity).where(entity.user_id == user.id))).scalars())

    conversations = []
    for c in await rows(Conversation):
        q = select(Message).where(Message.conversation_id == c.id).order_by(Message.created_at)
        messages = [ser.message(m) for m in (await db.execute(q)).scalars()]
        conversations.append({**ser.conversation(c), "messages": messages})
    return {
        "format": "nexus-export-v1",
        "exported_at": datetime.now(UTC),
        "account": public_user(user),
        "projects": [ser.pick(p, "id", "name", "description", "created_at") for p in await rows(Project)],
        "conversations": conversations,
        "memories": [ser.memory(m) for m in await rows(Memory)],
        "documents": [ser.document(d) for d in await rows(Document)],
        "missions": [ser.mission(m) for m in await rows(Mission)],
        "usage": [
            ser.pick(u, "created_at", "agent", "kind", "model", "input_tokens", "output_tokens", "status",
                     "estimated_cost", "confirmed_cost")
            for u in await rows(UsageRecord)
        ],
    }  # fmt: skip


async def delete_mission(db: AsyncSession, mission: Mission) -> None:
    """Efface aussi les points de reprise LangGraph et l'espace de travail, qui contiennent du contenu."""
    if mission.status in ACTIVE:
        raise NexusError("Annule la mission avant de la supprimer.", code="mission_active")
    mission_id = mission.id
    await db.delete(mission)
    await db.commit()
    await delete_state(mission_id)
    await _remove_tree(get_settings().data_dir / "workspaces" / str(mission_id))


async def _remove_tree(path: Any) -> None:
    await asyncio.to_thread(shutil.rmtree, path, True)


async def delete_conversation(db: AsyncSession, user_id: uuid.UUID, conversation: Conversation) -> None:
    images = await db.execute(
        select(Document.id).where(Document.conversation_id == conversation.id, Document.kind == "image")
    )
    ids = list(images.scalars())
    missions = (await db.execute(select(Mission).where(Mission.conversation_id == conversation.id))).scalars().all()
    if any(m.status in ACTIVE for m in missions):
        raise NexusError("Une mission de cette conversation est en cours. Annule-la d'abord.", code="mission_active")
    for m in missions:
        await delete_mission(db, m)
    await db.delete(conversation)
    await db.commit()
    for i in ids:
        await asyncio.to_thread(image_path(user_id, i).unlink, missing_ok=True)


async def erase_account(db: AsyncSession, user: User) -> None:
    missions = list((await db.execute(select(Mission.id).where(Mission.user_id == user.id))).scalars())
    user_id = user.id
    await db.delete(user)  # les clés étrangères effacent le reste en cascade
    await db.commit()
    for m in missions:
        await delete_state(m)
        await _remove_tree(get_settings().data_dir / "workspaces" / str(m))
    await _remove_tree(get_settings().data_dir / "images" / str(user_id))


async def apply_retention(db: AsyncSession) -> int:
    """Supprime les conversations non épinglées plus anciennes que la durée choisie par chaque utilisateur."""
    removed = 0
    for user in (await db.execute(select(User))).scalars().all():
        days = int(user.settings.get("retention_days") or 0)
        if not days:
            continue
        limit = datetime.now(UTC) - timedelta(days=days)
        old = await db.execute(
            select(Conversation).where(
                Conversation.user_id == user.id, Conversation.updated_at < limit, Conversation.pinned.is_(False)
            )
        )
        for c in old.scalars().all():
            try:
                await delete_conversation(db, user.id, c)
                removed += 1
            except NexusError:
                continue
    return removed
