"""Lien tenu par le compagnon Windows avec le modèle du PC. Réservé à l'administrateur : ce modèle sert à tout le serveur."""

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, Path

from app.api.deps import Db, link_admin
from app.core.background import spawn
from app.core.logging import error_info, log
from app.database.session import session_maker
from app.models import User
from app.providers import ollama, pc_link
from app.router.registry import refresh_registry
from app.schemas.api import PcAnswerIn
from app.services import warm
from app.services.sse import SseResponse, sse_response

# Hors du routeur commun : une réponse arrive en centaines de morceaux, que la limite par minute couperait.
router = APIRouter(prefix="/pc", tags=["pc"])
LinkAdmin = Annotated[User, Depends(link_admin)]


async def _discover() -> None:
    """Relit les modèles du PC dès que son compagnon se connecte."""
    try:
        async with asyncio.timeout(20), session_maker()() as db:
            await refresh_registry(db, "ollama")
    except Exception as exc:
        log.warning("modeles_du_pc_illisibles", **error_info(exc))


@router.post("/link")
async def link(user: LinkAdmin, db: Db) -> SseResponse:
    user_id = user.id
    await db.close()  # le flux dure des minutes : il ne garde pas de connexion à la base

    async def events():  # type: ignore[no-untyped-def]
        async for name, data in pc_link.serve(user_id):
            yield name, data
            if name == "ready":
                ollama.forget(pc_link.URL)
                await warm.cold()
                spawn(_discover())

    return sse_response(events())


@router.post("/warm", status_code=204)
async def prepare(user: LinkAdmin) -> None:
    """La personne ouvre Aira : le modèle du PC se prépare pendant qu'elle écrit."""
    spawn(warm.warm(user.id, "pc"))


@router.post("/link/{job}", status_code=204)
async def link_answer(job: Annotated[str, Path(pattern="^[0-9a-f]{32}$")], body: PcAnswerIn, user: LinkAdmin) -> None:
    await pc_link.answer(user.id, job, body.model_dump(exclude_defaults=True))
