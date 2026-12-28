"""Fichiers du PC de l'utilisateur, par l'intermédiaire du compagnon Windows.

Le serveur ne fait que demander : dossiers autorisés, fichiers protégés et accords sont contrôlés par le compagnon, sur le
PC. Une demande vit dans ce processus, qui tient aussi la réponse en cours. Elle n'est écrite ni en base ni dans Redis.
"""

import asyncio
import base64
import binascii
import uuid
from typing import Any

from app.core.errors import NotFound, OriaError
from app.documents.extract import extract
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


async def device_call(ctx: ToolContext, args: dict[str, Any]) -> str:
    waiting = _waiting.get((ctx.user_id, ctx.device_request or ""))
    if waiting is None:
        raise OriaError("Le compagnon Windows n'est pas connecté à cette conversation.")
    try:
        answer = await asyncio.wait_for(waiting, PATIENCE)
    except TimeoutError:
        raise OriaError("L'utilisateur n'a pas répondu sur son PC.") from None
    if answer.error:
        raise OriaError(answer.error)
    if answer.data_b64 is None:
        return answer.text
    try:
        data = base64.b64decode(answer.data_b64, validate=True)
    except binascii.Error:
        raise OriaError("Le fichier reçu du PC est illisible.") from None
    kind, sections = await asyncio.to_thread(extract, answer.name, data)
    if kind == "image":
        raise OriaError("Une image ne se lit pas ainsi : propose à l'utilisateur de la glisser sur le compagnon.")
    text = "\n\n".join(f"[{s.location}]\n{s.text}" if s.location else s.text for s in sections)
    start = int(args.get("start") or 0)
    part, end = text[start : start + PAGE], start + PAGE
    more = f"\n[… suite : rappelle pc_read avec start={end}, sur {len(text)} caractères]" if end < len(text) else ""
    return (part or "(rien à cet endroit du fichier)") + more
