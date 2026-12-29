"""Accès au Web par OpenRouter : une clé suffit, sans compte auprès d'un moteur de recherche."""

import asyncio
import re
import time
from decimal import Decimal

from app.billing import service as billing
from app.core.background import spawn
from app.core.errors import OriaError
from app.core.logging import error_info, log
from app.database.session import session_maker
from app.privacy.policy import enforce, enforce_mail, enforce_pc, rules
from app.providers.base import ModelInfo, ProviderError, Usage
from app.providers.openai_compatible import Found, OpenRouterProvider
from app.providers.registry import get_providers
from app.services import llm

# Petits modèles chargés de lancer la recherche : le second ne sert que si le premier échoue.
SEARCHERS = ("google/gemini-3.1-flash-lite", "openai/gpt-6-luna")
# Ordre de grandeur réservé sur le budget avant l'appel. Le coût confirmé par OpenRouter le remplace ensuite.
EXPECTED_COST = Decimal("0.01")
URL = re.compile(r"https?://[^\s<>\"'()\[\]{}|\\^`*]+")


def urls_in(text: str) -> list[str]:
    return list(dict.fromkeys(u.rstrip(".,;:!?…»") for u in URL.findall(text)))


async def search(ctx: llm.CallContext, query: str) -> tuple[Found, llm.CallCost]:
    enforce(ctx.privacy, ModelInfo("openrouter", "recherche", "recherche"))
    if ctx.mail_data:
        enforce_mail(ModelInfo("openrouter", "recherche", "recherche"))
    if ctx.pc_data:
        enforce_pc(ModelInfo("openrouter", "recherche", "recherche"), "none", ctx.pc_allowed)
    async with session_maker()() as db:
        provider = (await get_providers(db)).get("openrouter")
    if not isinstance(provider, OpenRouterProvider):
        raise OriaError("La recherche Web demande une clé OpenRouter, à ajouter dans Modèles IA.")
    spent: llm.CallCost | None = None
    failure: ProviderError | None = None
    for model in SEARCHERS:
        try:
            found, cost = await _attempt(ctx, provider, model, query)
        except ProviderError as exc:
            log.warning("recherche_en_echec", model=model, kind=exc.kind)
            failure = exc
            if exc.kind in ("auth", "credits"):
                break
            continue
        spent = cost.plus(spent)
        if found.results:
            return found, spent
    if spent:
        return Found("", [], None), spent
    raise OriaError(f"La recherche Web a échoué. {failure.user_message if failure else ''}".strip())


async def _attempt(
    ctx: llm.CallContext, provider: OpenRouterProvider, model_id: str, query: str
) -> tuple[Found, llm.CallCost]:
    # La comptabilité raisonne en unités de sortie : ici, une unité vaut une recherche.
    info = ModelInfo("openrouter", model_id, model_id, input_price=Decimal(0), output_price=EXPECTED_COST)
    async with session_maker()() as db, db.begin():
        await billing.lock_user_budget(db, ctx.user_id)
        state = await billing.budget_state(db, ctx.user_id, ctx.conversation_id, ctx.mission_id)
        try:
            record = await billing.reserve(
                db, user_id=ctx.user_id, model=info, input_tokens=0, output_tokens=1,
                max_cost=None if ctx.confirm_over_budget else state.remaining,
                conversation_id=ctx.conversation_id, mission_id=ctx.mission_id, agent=ctx.agent, kind="search",
            )  # fmt: skip
        except llm.BudgetBlocked as exc:
            raise llm.budget_error(state) from exc
    started = time.monotonic()

    async def settle(success: bool, cost: Decimal | None = None) -> llm.CallCost:
        async with session_maker()() as db, db.begin():
            r = await billing.settle(
                db, record, info, Usage(0, 1, cost) if success else None, success=success, billable=success,
                latency_ms=int((time.monotonic() - started) * 1000),
            )  # fmt: skip
            amount = r.confirmed_cost if r.confirmed_cost is not None else r.estimated_cost
            return llm.CallCost(Decimal(amount), r.status, 0, 0)

    try:
        found = await provider.search(model_id, query, rules(ctx.privacy).no_retention)
    except asyncio.CancelledError:
        spawn(settle(True))  # interrompue par l'utilisateur : la recherche est sans doute facturée quand même
        raise
    except ProviderError:
        await settle(False)
        raise
    except Exception as exc:
        log.error("reponse_fournisseur_illisible", provider="openrouter", **error_info(exc))
        await settle(False)
        raise ProviderError("openrouter", "unavailable") from exc
    if not found.results:  # le modèle a cité ses sources dans son texte seulement
        found.results = [{"title": u, "url": u, "excerpt": ""} for u in urls_in(found.text)]
    return found, await settle(True, found.cost)
