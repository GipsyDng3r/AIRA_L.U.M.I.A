"""Création et retouche d'images par OpenRouter, avec les mêmes règles de confidentialité et de budget que le texte."""

import asyncio
import base64
import time
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.billing import service as billing
from app.core.background import spawn
from app.core.errors import AiraError
from app.core.logging import error_info, log
from app.database.session import session_maker
from app.documents.extract import IMAGES, UnsupportedDocument, check_image
from app.models import User
from app.privacy.policy import enforce, enforce_mail, enforce_pc, rules
from app.providers.base import Image, ModelInfo, ProviderError, Usage
from app.providers.openai_compatible import ImageOffer, OpenRouterProvider
from app.providers.registry import get_providers
from app.router.selector import Strategy
from app.services import llm

# Du premier choix au dernier recours. Aucun prix ici : OpenRouter les donne au moment de l'appel.
CHOICES = {
    Strategy.ECONOMY: ("black-forest-labs/flux-3-image-klein", "qwen/qwen-image-2.1-turbo", "bytedance-seed/seedream-5-5"),
    Strategy.BALANCED: (
        "bytedance-seed/seedream-5-5", "bytedance-seed/seedream-5-0-flash", "black-forest-labs/flux-3-image-klein",
    ),
    Strategy.QUALITY: ("openai/gpt-image-2.6-flare", "google/gemini-nano-banana-3", "bytedance-seed/seedream-5-5"),
}  # fmt: skip
# Seuls ces modèles sont servis sans conservation des données, ce qu'exige le mode incognito.
NO_RETENTION = ("google/gemini-3.1-flash-lite-image", "microsoft/mai-image-2.7-flash")
SELECTABLE = tuple(dict.fromkeys([m for group in CHOICES.values() for m in group] + list(NO_RETENTION)))
OFFER_SECONDS = 3600
_offers: dict[str, tuple[float, ImageOffer]] = {}


PORTRAIT = Path(__file__).resolve().parents[1] / "assets" / "aira.jpg"
# Placé avant la scène demandée. Aira reste reconnaissable, adulte et dans un registre sobre, quelle que soit la demande.
IDENTITY = (
    "The reference picture shows Aira, an adult anime woman. Draw this same character: same face, blue eyes, blonde hair in "
    "two buns with black ribbons, large white angel wings, and two thin glowing neon rings, one blue and one violet, around "
    "her. Same clean anime art style. Keep her outfit from the reference, unless the scene calls for other clothes: then "
    "choose a modest, covering one suited to it, such as a long summer dress at the beach. Natural, relaxed pose, tasteful "
    "and non-suggestive framing. No text. Scene: "
)


def portrait() -> Image:
    return Image("image/jpeg", base64.b64encode(PORTRAIT.read_bytes()).decode())


@dataclass(slots=True)
class Painted:
    data: bytes
    extension: str
    model: str
    cost: llm.CallCost


async def _provider() -> OpenRouterProvider:
    async with session_maker()() as db:
        provider = (await get_providers(db)).get("openrouter")
    if not isinstance(provider, OpenRouterProvider):
        raise AiraError(
            "La création d'images passe par OpenRouter, et sa clé n'est pas enregistrée sur ce serveur. Ajoute-la dans "
            "« Modèles IA »."
        )
    return provider


async def _offer(provider: OpenRouterProvider, model: str) -> ImageOffer:
    known = _offers.get(model)
    if known and time.monotonic() - known[0] < OFFER_SECONDS:
        return known[1]
    offer = await provider.image_offer(model)
    _offers[model] = (time.monotonic(), offer)
    return offer


async def catalog() -> list[dict[str, Any]]:
    """Modèles proposés dans les réglages, avec leur prix du moment."""
    provider = await _provider()

    async def one(model: str) -> dict[str, Any] | None:
        try:
            price = (await _offer(provider, model)).price(0)
        except ProviderError:
            return None
        return {"id": model, "price_usd": float(price) if price is not None else None}

    return [m for m in await asyncio.gather(*(one(m) for m in SELECTABLE)) if m]


def _checked(data: bytes) -> str:
    """Extension réelle de l'image reçue. Tout autre contenu est écarté."""
    for ext in ("png", "jpg", "webp"):
        if data.startswith(IMAGES[ext]):
            check_image(f"image.{ext}", data)
            return ext
    raise UnsupportedDocument("Le générateur n'a pas renvoyé une image lisible.")


async def paint(ctx: llm.CallContext, prompt: str, ratio: str, references: Sequence[Image] = ()) -> Painted:
    policy = rules(ctx.privacy)
    enforce(ctx.privacy, ModelInfo("openrouter", "image", "image"))
    if ctx.mail_data:
        enforce_mail(ModelInfo("openrouter", "image", "image"))
    if ctx.pc_data:
        enforce_pc(ModelInfo("openrouter", "image", "image"), "none", ctx.pc_allowed)
    provider = await _provider()
    async with session_maker()() as db:
        user = await db.get(User, ctx.user_id)
    chosen = user.settings.get("image_model", "auto") if user else "auto"
    candidates: tuple[str, ...]
    if policy.no_retention:
        candidates = NO_RETENTION
    elif chosen in SELECTABLE:
        candidates = (chosen,)
    else:
        candidates = CHOICES[ctx.strategy]
    failure: AiraError | None = None
    for model in candidates:
        try:
            return await _attempt(ctx, provider, model, prompt, ratio, references, policy.no_retention)
        except llm.BudgetBlocked as exc:
            failure = exc  # un modèle suivant peut coûter moins cher
        except ProviderError as exc:
            log.warning("image_en_echec", model=model, kind=exc.kind)
            if exc.kind == "refusal":  # un refus n'est pas contourné en essayant ailleurs
                raise AiraError("Le générateur d'images a refusé cette description.", code="image_refusee") from exc
            if exc.kind == "auth":
                raise AiraError(
                    "L'image n'a pas pu être créée : OpenRouter refuse la clé enregistrée sur ce serveur. Remplace-la dans "
                    "« Modèles IA »."
                ) from exc
            failure = failure or AiraError(f"L'image n'a pas pu être créée. {exc.user_message}", code="image_en_echec")
            if exc.kind == "credits":
                break
        except UnsupportedDocument as exc:
            failure = failure or exc
    assert failure is not None
    raise failure


async def _attempt(
    ctx: llm.CallContext, provider: OpenRouterProvider, model_id: str, prompt: str, ratio: str,
    references: Sequence[Image], no_retention: bool,
) -> Painted:  # fmt: skip
    offer = await _offer(provider, model_id)
    references = references[: offer.max_references]
    price = offer.price(len(references))
    # La comptabilité raisonne en unités de sortie : ici, une unité vaut une image.
    info = ModelInfo(
        "openrouter", model_id, model_id, input_price=Decimal(0) if price is not None else None, output_price=price
    )
    async with session_maker()() as db, db.begin():
        await billing.lock_user_budget(db, ctx.user_id)
        state = await billing.budget_state(db, ctx.user_id, ctx.conversation_id, ctx.mission_id)
        remaining = None if ctx.confirm_over_budget else state.remaining
        try:
            record = await billing.reserve(
                db, user_id=ctx.user_id, model=info, input_tokens=0, output_tokens=1, max_cost=remaining,
                conversation_id=ctx.conversation_id, mission_id=ctx.mission_id, agent=ctx.agent, kind="image",
            )  # fmt: skip
        except llm.BudgetBlocked as exc:
            raise llm.budget_error(state, unknown_price=price is None) from exc
    started = time.monotonic()

    async def settle(success: bool, cost: Decimal | None = None) -> llm.CallCost:
        async with session_maker()() as db, db.begin():
            r = await billing.settle(
                db, record, info, Usage(0, 1, cost) if success else None, success=success, billable=success,
                latency_ms=int((time.monotonic() - started) * 1000),
            )  # fmt: skip
            amount = r.confirmed_cost if r.confirmed_cost is not None else r.estimated_cost
            return llm.CallCost(None if r.status == "unknown" else Decimal(amount), r.status, 0, 0)

    try:
        data, cost = await provider.generate_image(model_id, prompt, offer, ratio, references, no_retention)
    except asyncio.CancelledError:
        spawn(settle(True))  # interrompue par l'utilisateur : le fournisseur la facture sans doute quand même
        raise
    except ProviderError:
        await settle(False)
        raise
    except Exception as exc:
        log.error("reponse_fournisseur_illisible", provider="openrouter", **error_info(exc))
        await settle(False)
        raise ProviderError("openrouter", "unavailable") from exc
    paid = await settle(True, cost)
    return Painted(data, _checked(data), model_id, paid)
