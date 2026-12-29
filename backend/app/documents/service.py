"""Bibliothèque documentaire : import, indexation et recherche, isolés par utilisateur."""

import asyncio
import uuid
from typing import Any

from sqlalchemy import ColumnElement, exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AiraError, NotFound
from app.core.logging import error_info, log
from app.documents import tables
from app.documents.extract import Section, UnsupportedDocument, check_image, chunk, extract, file_kind
from app.documents.render import MIME, extension
from app.memory.search import embed, hybrid_search
from app.models import Conversation, Document, DocumentChunk, Message
from app.privacy.policy import rules


def image_path(user_id: uuid.UUID, document_id: uuid.UUID) -> Any:
    return get_settings().data_dir / "images" / str(user_id) / str(document_id)


def file_path(user_id: uuid.UUID, document_id: uuid.UUID) -> Any:
    """Contenu d'un fichier créé par Aira. Des fichiers importés, seuls les tableaux sont gardés."""
    return get_settings().data_dir / "files" / str(user_id) / str(document_id)


def content_path(doc: Document) -> Any:
    return file_path(doc.user_id, doc.id) if doc.stored else image_path(doc.user_id, doc.id)


def _write(path: Any, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.write_bytes(data)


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
        raise AiraError("Le fichier dépasse la taille maximale.", code="fichier_trop_grand")
    kind, sections = await asyncio.to_thread(extract, name, data)
    doc = Document(
        id=uuid.uuid4(), user_id=user_id, project_id=project_id, conversation_id=conversation_id, name=name[:255],
        kind=kind, mime=check_image(name, data) if kind == "image" else "text/plain", size=len(data),
        char_count=sum(len(s.text) for s in sections), local_only=local_only, status="ready",
    )  # fmt: skip
    db.add(doc)
    await db.flush()
    if kind == "image":
        await asyncio.to_thread(_write, image_path(user_id, doc.id), data)
        return doc
    await _index(db, doc, sections)
    await _tabulate(doc, data)
    return doc


async def _tabulate(doc: Document, data: bytes) -> bool:
    """Garde les tableaux d'un fichier pour les calculs. Un tableau étrange n'empêche pas de lire le document."""
    if doc.kind not in ("csv", "xlsx"):
        return False
    path = tables.tables_path(doc.user_id, doc.id)
    try:
        return await asyncio.to_thread(tables.build, doc.name, doc.kind, data, path)
    except Exception as exc:
        log.warning("tableau_illisible", **error_info(exc))
        await asyncio.to_thread(path.unlink, True)
        return False


async def conversation_tables(db: AsyncSession, conv: Conversation) -> tables.Tables | None:
    """Tableaux joints ou créés dans la conversation. D'un fichier modifié, seule la dernière version compte."""
    q = select(Document).where(Document.conversation_id == conv.id, Document.kind.in_(("csv", "xlsx")))
    if rules(conv.privacy_mode).external_models:
        q = q.where(Document.local_only.is_(False))
    latest: dict[str, Document] = {}
    for d in (await db.execute(q.order_by(Document.created_at.desc()))).scalars():
        latest.setdefault(d.name, d)
    found = [(d.name, tables.tables_path(d.user_id, d.id)) for d in latest.values()]
    if not found:
        return None
    result = await asyncio.to_thread(tables.gather, found)
    return result if result.files else None


async def store_generated(
    db: AsyncSession, user_id: uuid.UUID, conversation_id: uuid.UUID, name: str, data: bytes, source: str,
    *, local_only: bool,
) -> Document:  # fmt: skip
    """Conserve un fichier créé par Aira. Son texte source est indexé, pour qu'elle puisse le modifier ensuite."""
    try:
        kind = file_kind(name)
    except UnsupportedDocument:
        kind = "file"
    mime = MIME.get(extension(name), "application/octet-stream")
    if kind == "image":
        try:
            mime = check_image(name, data)
        except UnsupportedDocument:  # une extension ne suffit pas : ce contenu ne sera jamais affiché
            kind = "file"
    source = source.replace("\x00", "")
    doc = Document(
        id=uuid.uuid4(), user_id=user_id, conversation_id=conversation_id, name=name, size=len(data), stored=True,
        kind=kind, mime=mime, char_count=len(source), local_only=local_only, status="ready",
    )  # fmt: skip
    db.add(doc)
    await db.flush()
    await asyncio.to_thread(_write, file_path(user_id, doc.id), data)
    if source.strip():
        await _index(db, doc, [Section("", source)])
    await _tabulate(doc, data)
    return doc


async def _index(db: AsyncSession, doc: Document, sections: list[Section]) -> None:
    parts = await asyncio.to_thread(chunk, sections)
    vectors = await embed(db, doc.user_id, [p.text for p in parts], external_allowed=not doc.local_only)
    db.add_all(
        DocumentChunk(
            document_id=doc.id, user_id=doc.user_id, position=i, location=p.location, content=p.text,
            embedding=vectors[1][i] if vectors else None, embedding_model=vectors[0] if vectors else None,
        )
        for i, p in enumerate(parts)
    )  # fmt: skip
    await db.flush()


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
    await remove_files(user_id, [document_id])


async def remove_files(user_id: uuid.UUID, ids: list[uuid.UUID]) -> None:
    def remove() -> None:
        for i in ids:
            image_path(user_id, i).unlink(missing_ok=True)
            file_path(user_id, i).unlink(missing_ok=True)
            tables.tables_path(user_id, i).unlink(missing_ok=True)

    await asyncio.to_thread(remove)


async def read_document(
    db: AsyncSession, user_id: uuid.UUID, document_id: uuid.UUID, offset: int = 0, limit: int = 8
) -> list[DocumentChunk]:
    await get_document(db, user_id, document_id)
    q = select(DocumentChunk).where(DocumentChunk.document_id == document_id)
    return list((await db.execute(q.order_by(DocumentChunk.position).offset(offset).limit(limit))).scalars())


def reserved() -> ColumnElement[bool]:
    """Document d'une conversation qui contient des données du PC ou des mails : d'autres fournisseurs n'y ont pas droit."""
    return exists().where(
        Message.conversation_id == Document.conversation_id,
        or_(Message.meta["pc_data"].as_boolean(), Message.meta["mail_data"].as_boolean()),
    )


async def search_documents(
    db: AsyncSession,
    user_id: uuid.UUID,
    query: str,
    *,
    privacy: str = "local",
    document_ids: list[uuid.UUID] | None = None,
    project_id: uuid.UUID | None = None,
    limit: int = 6,
    elsewhere: bool = False,
) -> list[dict[str, Any]]:
    """`elsewhere` : lu hors de sa conversation, par exemple dans une mission."""
    external = rules(privacy).external_models
    allowed = select(Document.id).where(Document.user_id == user_id)
    if elsewhere and external:
        allowed = allowed.where(~reserved())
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
    rows = await db.execute(select(Document.id, Document.name).where(Document.id.in_({c.document_id for c, _ in hits})))
    names = {r.id: r.name for r in rows}
    return [
        {
            "document_id": str(c.document_id), "document": names.get(c.document_id, "?"), "location": c.location,
            "position": c.position, "content": c.content, "score": round(score, 4),
        }
        for c, score in hits
    ]  # fmt: skip
