"""Voix Sabrina, produite en ligne par OpenRouter. Gratuite : aucun autre modèle ne prend le relais."""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AiraError, NotFound, PrivacyViolation, RateLimited
from app.core.logging import log
from app.models import Conversation, User
from app.privacy.policy import enforce, enforce_mail, enforce_pc, rules
from app.providers.base import ModelInfo, ProviderError
from app.providers.openai_compatible import OpenRouterProvider
from app.providers.registry import get_providers
from app.services import llm

# « :free » est indispensable : le même modèle sans ce suffixe est payant.
MODEL = "heygen/heygen-voice-1-turbo:free"
VOICE = "sabrina"
RATE = 44_100
KEY_MISSING = "Il manque la clé OpenRouter sur le serveur d'Aira. Ajoute-la dans « Modèles IA », sur le site d'Aira."
KEY_REFUSED = (
    "OpenRouter refuse la clé enregistrée sur le serveur d'Aira. Remplace-la dans « Modèles IA », sur le site d'Aira."
)


async def _check(db: AsyncSession, user: User, conversation_id: uuid.UUID | None) -> None:
    """Le texte lu suit les règles de la conversation d'où il vient."""
    privacy = str(user.settings.get("default_privacy") or "memory")
    if conversation_id:
        conv = await db.get(Conversation, conversation_id)
        if conv is None or conv.user_id != user.id:
            raise NotFound("Conversation introuvable.")
        privacy = conv.privacy_mode
    target = ModelInfo("openrouter", MODEL, MODEL)
    enforce(privacy, target)
    if rules(privacy).no_retention:
        raise PrivacyViolation("Ce service ne garantit pas de ne rien conserver.")
    if await llm.conversation_mail(db, conversation_id):
        enforce_mail(target)
    pc_data, agreed = await llm.conversation_pc(db, conversation_id)
    if pc_data:
        enforce_pc(target, "none", agreed)


async def say(db: AsyncSession, user: User, text: str, conversation_id: uuid.UUID | None) -> bytes:
    """Son brut : un canal, 16 bits, 44,1 kHz."""
    await _check(db, user, conversation_id)
    provider = (await get_providers(db)).get("openrouter")
    await db.close()  # la voix peut mettre des secondes : la connexion à la base est rendue
    if not isinstance(provider, OpenRouterProvider):
        raise AiraError(KEY_MISSING, code="voix_sans_cle")
    try:
        return await provider.speech(MODEL, VOICE, text)
    except ProviderError as exc:
        log.warning("voix_en_echec", kind=exc.kind)
        if exc.kind == "auth":
            raise AiraError(KEY_REFUSED, code="voix_sans_cle") from exc
        if exc.kind in ("rate_limit", "credits"):
            raise RateLimited("La limite gratuite de la voix Sabrina est atteinte.", code="voix_limite") from exc
        failure = AiraError("La voix Sabrina ne répond pas pour le moment.", code="voix_indisponible")
        failure.status = 503
        raise failure from exc
