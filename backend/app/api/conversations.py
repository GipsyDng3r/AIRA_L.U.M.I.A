import asyncio
import base64
import uuid
from typing import Any
from urllib.parse import unquote

from fastapi import APIRouter, Header, Request
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import serialize as ser
from app.api.deps import CurrentUser, Db
from app.billing.service import spent
from app.core.background import spawn
from app.core.config import get_settings
from app.core.errors import AiraError, NotFound, PrivacyViolation
from app.documents import service as documents
from app.documents.extract import check_image, extract
from app.memory.service import extract_memories
from app.models import Conversation, Document, Message, Project
from app.privacy.data import delete_conversation
from app.schemas.api import (
    ConversationImportIn,
    ConversationIn,
    ConversationPatch,
    DeviceAnswerIn,
    IncognitoIn,
    MessageIn,
    ProjectIn,
)  # fmt: skip
from app.services import warm
from app.services.chat import stream_incognito, stream_message
from app.services.sse import sse_response
from app.tools.device import answer_request

router = APIRouter()


async def owned(db: AsyncSession, entity: Any, user_id: uuid.UUID, item_id: uuid.UUID, label: str) -> Any:
    """Un objet d'autrui répond comme un objet inexistant."""
    row = (await db.execute(select(entity).where(entity.id == item_id, entity.user_id == user_id))).scalar_one_or_none()
    if row is None:
        raise NotFound(f"{label} introuvable.")
    return row


async def check_project(db: AsyncSession, user_id: uuid.UUID, project_id: uuid.UUID | None) -> None:
    if project_id:
        await owned(db, Project, user_id, project_id, "Projet")


# --- Projets -----------------------------------------------------------------------------------------


@router.get("/projects", tags=["projets"])
async def list_projects(user: CurrentUser, db: Db) -> list[dict[str, Any]]:
    rows = (await db.execute(select(Project).where(Project.user_id == user.id).order_by(Project.name))).scalars()
    return [ser.pick(p, "id", "name", "description", "created_at") for p in rows]


@router.post("/projects", status_code=201, tags=["projets"])
async def create_project(body: ProjectIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    p = Project(id=uuid.uuid4(), user_id=user.id, **body.model_dump())
    db.add(p)
    await db.commit()
    await db.refresh(p)
    return ser.pick(p, "id", "name", "description", "created_at")


@router.put("/projects/{project_id}", tags=["projets"])
async def update_project(project_id: uuid.UUID, body: ProjectIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    p = await owned(db, Project, user.id, project_id, "Projet")
    p.name, p.description = body.name, body.description
    await db.commit()
    return ser.pick(p, "id", "name", "description", "created_at")


@router.delete("/projects/{project_id}", status_code=204, tags=["projets"])
async def delete_project(project_id: uuid.UUID, user: CurrentUser, db: Db) -> None:
    await db.delete(await owned(db, Project, user.id, project_id, "Projet"))
    await db.commit()


# --- Conversations -----------------------------------------------------------------------------------


@router.get("/conversations", tags=["conversations"])
async def list_conversations(
    user: CurrentUser, db: Db, q: str = "", archived: bool = False, project_id: uuid.UUID | None = None,
    limit: int = 50, offset: int = 0,
) -> dict[str, Any]:  # fmt: skip
    if user.role == "admin" and get_settings().local_first and user.settings.get("prefer_local", True):
        spawn(warm.warm(user.id, "web"))  # le site ou Android vient de s'ouvrir : le modèle du PC se prépare
    where = [Conversation.user_id == user.id, Conversation.archived == archived]
    if project_id:
        where.append(Conversation.project_id == project_id)
    if q.strip():
        term = "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        inside = select(Message.conversation_id).where(Message.content.ilike(term))
        where.append(or_(Conversation.title.ilike(term), Conversation.id.in_(inside)))
    total = (await db.execute(select(func.count()).select_from(Conversation).where(*where))).scalar_one()
    rows = await db.execute(
        select(Conversation)
        .where(*where)
        .order_by(Conversation.pinned.desc(), Conversation.updated_at.desc())
        .limit(min(max(limit, 1), 200))
        .offset(max(offset, 0))
    )
    return {"total": total, "items": [ser.conversation(c) for c in rows.scalars()]}


@router.post("/conversations", status_code=201, tags=["conversations"])
async def create_conversation(body: ConversationIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    await check_project(db, user.id, body.project_id)
    data = body.model_dump()
    data["title"] = data["title"] or "Nouvelle conversation"
    c = Conversation(id=uuid.uuid4(), user_id=user.id, **data)
    db.add(c)
    await db.commit()
    await db.refresh(c)
    return ser.conversation(c)


@router.post("/conversations/import", status_code=201, tags=["conversations"])
async def import_conversation(body: ConversationImportIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    c = Conversation(id=uuid.uuid4(), user_id=user.id, title=body.title, privacy_mode=body.privacy_mode)
    db.add(c)
    await db.flush()
    for m in body.messages:
        db.add(Message(conversation_id=c.id, role=m.role, content=m.content, meta={"imported": True}))
        await db.flush()  # conserve l'ordre chronologique
    await db.commit()
    await db.refresh(c)
    return ser.conversation(c)


@router.get("/conversations/{conversation_id}", tags=["conversations"])
async def get_conversation(conversation_id: uuid.UUID, user: CurrentUser, db: Db) -> dict[str, Any]:
    c = await owned(db, Conversation, user.id, conversation_id, "Conversation")
    q = select(Message).where(Message.conversation_id == c.id).order_by(Message.created_at)
    docs = select(Document).where(Document.conversation_id == c.id).order_by(Document.created_at)
    return {
        **ser.conversation(c),
        "summary": c.summary,
        "summary_until": c.summary_until,
        "messages": [ser.message(m) for m in (await db.execute(q)).scalars()],
        "documents": [ser.document(d) for d in (await db.execute(docs)).scalars()],
        "spent_usd": float(await spent(db, user.id, conversation_id=c.id)),
    }


@router.patch("/conversations/{conversation_id}", tags=["conversations"])
async def patch_conversation(
    conversation_id: uuid.UUID, body: ConversationPatch, user: CurrentUser, db: Db
) -> dict[str, Any]:
    c = await owned(db, Conversation, user.id, conversation_id, "Conversation")
    changes = body.model_dump(exclude_unset=True)
    nullable = {"forced_model", "budget_usd", "project_id"}
    if any(v is None and k not in nullable for k, v in changes.items()):
        raise AiraError("Une valeur obligatoire est vide.")
    await check_project(db, user.id, changes.get("project_id"))
    if c.privacy_mode == "local" and changes.get("privacy_mode") == "memory":
        # Sinon tout l'historique local partirait chez un fournisseur au message suivant.
        used = (await db.execute(select(func.count()).where(Message.conversation_id == c.id))).scalar_one()
        if used:
            raise PrivacyViolation(
                "Une conversation 100 % locale ne peut pas être rendue accessible à des modèles externes."
            )
    for k, v in changes.items():
        setattr(c, k, v)
    if set(changes) <= {"pinned", "archived", "title", "project_id"}:
        c.updated_at = c.updated_at
        from sqlalchemy.orm.attributes import flag_modified

        flag_modified(c, "updated_at")  # ranger une conversation ne la fait pas remonter
    await db.commit()
    await db.refresh(c)
    return ser.conversation(c)


@router.delete("/conversations/{conversation_id}", status_code=204, tags=["conversations"])
async def remove_conversation(conversation_id: uuid.UUID, user: CurrentUser, db: Db) -> None:
    await delete_conversation(db, user.id, await owned(db, Conversation, user.id, conversation_id, "Conversation"))


@router.get("/conversations/{conversation_id}/export", tags=["conversations"])
async def export_conversation(conversation_id: uuid.UUID, user: CurrentUser, db: Db) -> dict[str, Any]:
    c = await owned(db, Conversation, user.id, conversation_id, "Conversation")
    q = select(Message).where(Message.conversation_id == c.id, Message.content != "").order_by(Message.created_at)
    return {
        "format": "aira-conversation-v1",
        "title": c.title,
        "privacy_mode": c.privacy_mode,
        "messages": [{"role": m.role, "content": m.content} for m in (await db.execute(q)).scalars()],
    }


@router.post("/conversations/{conversation_id}/messages", tags=["conversations"])
async def send_message(conversation_id: uuid.UUID, body: MessageIn, user: CurrentUser, db: Db) -> StreamingResponse:
    await owned(db, Conversation, user.id, conversation_id, "Conversation")
    return sse_response(stream_message(user, conversation_id, body))


@router.post("/device/{request_id}", status_code=204, tags=["conversations"])
async def device_answer(request_id: str, body: DeviceAnswerIn, user: CurrentUser) -> None:
    """Le compagnon Windows répond à un événement `device` de la conversation en cours."""
    answer_request(user.id, request_id, body)


@router.post("/conversations/{conversation_id}/extract-memories", tags=["mémoire"])
async def extract_now(conversation_id: uuid.UUID, user: CurrentUser, db: Db) -> dict[str, int]:
    """Action explicite de l'utilisateur. Les souvenirs trouvés restent des propositions à valider."""
    await owned(db, Conversation, user.id, conversation_id, "Conversation")
    return {"proposed": await extract_memories(db, conversation_id, "suggest")}


# --- Incognito ---------------------------------------------------------------------------------------


@router.post("/incognito/messages", tags=["incognito"])
async def incognito(body: IncognitoIn, user: CurrentUser) -> StreamingResponse:
    return sse_response(stream_incognito(user, body))


@router.post("/incognito/extract", tags=["incognito"])
async def incognito_extract(
    request: Request, user: CurrentUser, x_file_name: str = Header(max_length=1000)
) -> dict[str, Any]:
    """Lit un fichier en mémoire vive et le renvoie à l'appareil, sans rien écrire sur le disque."""
    name, data = unquote(x_file_name)[:255], await read_body(request)
    kind, sections = await asyncio.to_thread(extract, name, data)
    if kind == "image":
        return {"name": name, "kind": kind, "mime": check_image(name, data), "data_b64": base64.b64encode(data).decode()}
    text = "\n\n".join(f"[{s.location}]\n{s.text}" if s.location else s.text for s in sections)
    return {"name": name, "kind": kind, "text": text[:60_000], "truncated": len(text) > 60_000}


# --- Documents ---------------------------------------------------------------------------------------


async def read_body(request: Request) -> bytes:
    limit, data = get_settings().max_upload_bytes, bytearray()
    async for block in request.stream():
        data += block
        if len(data) > limit:
            raise AiraError("Le fichier dépasse la taille maximale.", code="fichier_trop_grand")
    return bytes(data)


@router.post("/documents", status_code=201, tags=["documents"])
async def upload_document(
    request: Request, user: CurrentUser, db: Db, x_file_name: str = Header(max_length=1000),
    project_id: uuid.UUID | None = None, conversation_id: uuid.UUID | None = None, local_only: bool = False,
) -> dict[str, Any]:  # fmt: skip
    """Le corps de la requête est le fichier ; son nom est dans X-File-Name (encodé façon URL)."""
    await check_project(db, user.id, project_id)
    if conversation_id:
        conv = await owned(db, Conversation, user.id, conversation_id, "Conversation")
        local_only = local_only or conv.privacy_mode == "local"
    data = await read_body(request)
    name = unquote(x_file_name).replace("\\", "/").split("/")[-1][:255]
    doc = await documents.import_document(
        db, user.id, name, data, project_id=project_id, conversation_id=conversation_id, local_only=local_only
    )
    await db.commit()
    await db.refresh(doc)
    return ser.document(doc)


@router.get("/documents", tags=["documents"])
async def list_documents(user: CurrentUser, db: Db, project_id: uuid.UUID | None = None) -> list[dict[str, Any]]:
    q = select(Document).where(Document.user_id == user.id)
    if project_id:
        q = q.where(Document.project_id == project_id)
    return [ser.document(d) for d in (await db.execute(q.order_by(Document.created_at.desc()))).scalars()]


@router.get("/documents/search", tags=["documents"])
async def search(q: str, user: CurrentUser, db: Db, project_id: uuid.UUID | None = None) -> list[dict[str, Any]]:
    # « memory » : la question peut être vectorisée par le service configuré. Les documents locaux en sont exclus,
    # puis cherchés séparément sans appel externe.
    hits = await documents.search_documents(db, user.id, q, privacy="memory", project_id=project_id)
    seen = {(h["document_id"], h["position"]) for h in hits}
    local = await documents.search_documents(db, user.id, q, privacy="local", project_id=project_id)
    await db.commit()
    return hits + [h for h in local if (h["document_id"], h["position"]) not in seen]


@router.get("/documents/{document_id}", tags=["documents"])
async def get_document(document_id: uuid.UUID, user: CurrentUser, db: Db, offset: int = 0) -> dict[str, Any]:
    d = await documents.get_document(db, user.id, document_id)
    chunks = await documents.read_document(db, user.id, document_id, max(offset, 0), 20)
    return {**ser.document(d), "chunks": [ser.pick(c, "position", "location", "content") for c in chunks]}


@router.get("/documents/{document_id}/image", tags=["documents"])
async def get_image(document_id: uuid.UUID, user: CurrentUser, db: Db) -> FileResponse:
    d = await documents.get_document(db, user.id, document_id)
    if d.kind != "image":
        raise NotFound("Ce document n'est pas une image.")
    return FileResponse(documents.content_path(d), media_type=d.mime, headers={"Cache-Control": "no-store"})


@router.get("/documents/{document_id}/file", tags=["documents"])
async def get_file(document_id: uuid.UUID, user: CurrentUser, db: Db) -> FileResponse:
    """Télécharge un fichier créé par Aira. Toujours en pièce jointe : son contenu n'est jamais affiché ici."""
    d = await documents.get_document(db, user.id, document_id)
    path = documents.file_path(user.id, d.id)
    if not d.stored or not path.is_file():
        raise NotFound("Seuls les fichiers créés par Aira peuvent être téléchargés.")
    return FileResponse(path, media_type="application/octet-stream", filename=d.name, headers={"Cache-Control": "no-store"})


@router.delete("/documents/{document_id}", status_code=204, tags=["documents"])
async def remove_document(document_id: uuid.UUID, user: CurrentUser, db: Db) -> None:
    await documents.delete_document(db, user.id, document_id)
    await db.commit()
