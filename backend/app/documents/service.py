"""Bibliothèque documentaire : import, indexation et recherche, isolés par utilisateur."""

import asyncio
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import NexusError, NotFound
from app.documents.extract import check_image, chunk, extract
from app.memory.search import embed, hybrid_search
from app.models import Document, DocumentChunk
from app.privacy.policy import rules


def image_path(user_id: uuid.UUID, document_id: uuid.UUID) -> Any:
    return get_settings().data_dir / "images" / str(user_id) / str(document_id)


async def import_document(
    db: AsyncSession,
    user_id: uuid.UUID,
    name: str,
    data: bytes,
    *,
    project_id: uuid.UUID | None = None,
    conversation_id: uuid.UUID | None = None,
    local_only: bool = False,
) -> Document:
    if len(data) > get_settings().max_upload_bytes:
        raise NexusError("Le fichier dépasse la taille maximale.", code="fichier_trop_grand")
    kind, sections = await asyncio.to_thread(extract, name, data)
    doc = Document(
        id=uuid.uuid4(), user_id=user_id, project_id=project_id, conversation_id=conversation_id, name=name[:255],
        kind=kind, mime=check_image(name, data) if kind == "image" else "text/plain", size=len(data),
        char_count=sum(len(s.text) for s in sections), local_only=local_only, status="ready",
    )  # fmt: skip
    db.add(doc)
    await db.flush()
    if kind == "image":
        path = image_path(user_id, doc.id)

        def save() -> None:
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            path.write_bytes(data)

        await asyncio.to_thread(save)
        return doc
    parts = await asyncio.to_thread(chunk, sections)
    vectors = await embed(db, user_id, [p.text for p in parts], external_allowed=not local_only)
    db.add_all(
        DocumentChunk(
            document_id=doc.id, user_id=user_id, position=i, location=p.location, content=p.text,
            embedding=vectors[1][i] if vectors else None, embedding_model=vectors[0] if vectors else None,
        )
        for i, p in enumerate(parts)
    )  # fmt: skip
    await db.flush()
    return doc


async def get_document(db: AsyncSession, user_id: uuid.UUID, document_id: uuid.UUID) -> Document:
    d = (
        await db.execute(select(Document).where(Document.id == document_id, Document.user_id == user_id))
    ).scalar_one_or_none()
    if d is None:
        raise NotFound("Document introuvable.")
    return d


async def delete_document(db: AsyncSession, user_id: uuid.UUID, document_id: uuid.UUID) -> None:
    d = await get_document(db, user_id, document_id)
    await db.delete(d)
    await db.flush()
    await asyncio.to_thread(image_path(user_id, document_id).unlink, missing_ok=True)


async def read_document(
    db: AsyncSession, user_id: uuid.UUID, document_id: uuid.UUID, offset: int = 0, limit: int = 8
) -> list[DocumentChunk]:
    await get_document(db, user_id, document_id)
    q = select(DocumentChunk).where(DocumentChunk.document_id == document_id)
    return list((await db.execute(q.order_by(DocumentChunk.position).offset(offset).limit(limit))).scalars())


async def search_documents(
    db: AsyncSession,
    user_id: uuid.UUID,
    query: str,
    *,
    privacy: str = "local",
    document_ids: list[uuid.UUID] | None = None,
    project_id: uuid.UUID | None = None,
    limit: int = 6,
) -> list[dict[str, Any]]:
    external = rules(privacy).external_models
    allowed = select(Document.id).where(Document.user_id == user_id)
    if external:
        allowed = allowed.where(Document.local_only.is_(False))
    if document_ids is not None:
        allowed = allowed.where(Document.id.in_(document_ids))
    if project_id:
        allowed = allowed.where((Document.project_id == project_id) | (Document.project_id.is_(None)))
    hits = await hybrid_search(
        db, DocumentChunk, user_id, query, filters=[DocumentChunk.document_id.in_(allowed)],
        external_allowed=external, limit=limit,
    )  # fmt: skip
    rows = await db.execute(
        select(Document.id, Document.name).where(Document.id.in_({c.document_id for c, _ in hits}))
    )
    names = {r.id: r.name for r in rows}
    return [
        {
            "document_id": str(c.document_id), "document": names.get(c.document_id, "?"), "location": c.location,
            "position": c.position, "content": c.content, "score": round(score, 4),
        }
        for c, score in hits
    ]  # fmt: skip
