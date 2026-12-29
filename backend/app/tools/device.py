"""Fichiers du PC de l'utilisateur, par l'intermédiaire du compagnon Windows.

Le serveur ne fait que demander : dossiers autorisés, fichiers protégés et accords sont contrôlés par le compagnon, sur le
PC. Une demande vit dans ce processus, qui tient aussi la réponse en cours. Elle n'est écrite ni en base ni dans Redis.
"""

import asyncio
import base64
import binascii
import tempfile
import uuid
from pathlib import Path
from typing import Any

from app.core.errors import NotFound, OriaError
from app.core.logging import error_info, log
from app.documents import tables
from app.documents.extract import extract
from app.providers.base import Image
from app.schemas.api import DeviceAnswerIn
from app.tools.base import MAX_OUTPUT, ToolContext

PATIENCE = 600  # secondes : la demande peut attendre un accord devant l'écran
PAGE = MAX_OUTPUT - 1_000  # caractères lus à la fois

_waiting: dict[tuple[uuid.UUID, str], asyncio.Future[DeviceAnswerIn]] = {}


def open_request(user_id: uuid.UUID) -> str:
    """À ouvrir avant de prévenir le compagnon : sa réponse pourrait sinon arriver trop tôt."""
    request_id = uuid.uuid4().hex
    _waiting[user_id, request_id] = asyncio.get_running_loop().create_future()
    return request_id


def close_request(user_id: uuid.UUID, request_id: str) -> None:
    if found := _waiting.pop((user_id, request_id), None):
        found.cancel()


def answer_request(user_id: uuid.UUID, request_id: str, answer: DeviceAnswerIn) -> None:
    found = _waiting.get((user_id, request_id))
    if found is None or found.done():
        raise NotFound("Cette demande n'attend plus de réponse.")
    found.set_result(answer)


async def _answer(ctx: ToolContext) -> DeviceAnswerIn:
    waiting = _waiting.get((ctx.user_id, ctx.device_request or ""))
    if waiting is None:
        raise OriaError("Le compagnon Windows n'est pas connecté à cette conversation.")
    try:
        answer = await asyncio.wait_for(waiting, PATIENCE)
    except TimeoutError:
        raise OriaError("L'utilisateur n'a pas répondu sur son PC.") from None
    if answer.error:
        raise OriaError(answer.error)
    return answer


def _decode(value: str) -> bytes:
    try:
        return base64.b64decode(value, validate=True)
    except binascii.Error:
        raise OriaError("Le fichier reçu du PC est illisible.") from None


async def window_call(ctx: ToolContext, args: dict[str, Any]) -> str:
    """Contenu d'une fenêtre : du texte, et son image si elle a été demandée."""
    answer = await _answer(ctx)
    if answer.data_b64:
        data = _decode(answer.data_b64)
        if not data.startswith(b"\xff\xd8\xff"):
            raise OriaError("L'image reçue du PC est illisible.")
        ctx.pictures.append(Image("image/jpeg", answer.data_b64))
    return answer.text


async def device_call(ctx: ToolContext, args: dict[str, Any]) -> str:
    answer = await _answer(ctx)
    if answer.data_b64 is None:
        return answer.text
    data = _decode(answer.data_b64)
    kind, sections = await asyncio.to_thread(extract, answer.name, data)
    if kind == "image":
        raise OriaError("Une image ne se lit pas ainsi : propose à l'utilisateur de la glisser sur le compagnon.")
    found = await _tabulate(ctx, answer.name, kind, data) if not args.get("start") else ""
    text = "\n\n".join(f"[{s.location}]\n{s.text}" if s.location else s.text for s in sections)
    start = int(args.get("start") or 0)
    end = start + PAGE - len(found)
    part = text[start:end]
    more = f"\n[… suite : rappelle pc_read avec start={end}, sur {len(text)} caractères]" if end < len(text) else ""
    return found + (part or "(rien à cet endroit du fichier)") + more


async def _tabulate(ctx: ToolContext, name: str, kind: str, data: bytes) -> str:
    """Un tableau lu sur le PC devient calculable, jusqu'à la fin de la réponse."""
    if kind not in ("csv", "xlsx"):
        return ""
    ctx.scratch = ctx.scratch or tempfile.TemporaryDirectory(prefix="aira-")
    path = Path(ctx.scratch.name) / f"{uuid.uuid4().hex}.db"
    try:
        if not await asyncio.to_thread(tables.build, name, kind, data, path):
            return ""
    except Exception as exc:  # le texte du fichier reste lisible
        log.warning("tableau_illisible", **error_info(exc))
        return ""
    ctx.tables = await asyncio.to_thread(tables.join, ctx.tables, name, path)
    return f"[Calculable avec data_query pendant cette réponse]\n{ctx.tables.description[: PAGE // 2]}\n\n"
