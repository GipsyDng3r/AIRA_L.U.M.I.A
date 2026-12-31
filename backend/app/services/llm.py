"""Passerelle unique vers les modèles : confidentialité, routage, budget, escalade et comptabilité.

Aucun autre module ne doit appeler un fournisseur de conversation directement.
"""

import asyncio
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import aclosing
from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Any

from sqlalchemy import select as select_rows
from sqlalchemy.ext.asyncio import AsyncSession

from app.billing import service as billing
from app.core import telemetry
from app.core.background import spawn
from app.core.config import get_settings
from app.core.errors import AiraError, BudgetBlocked, NoModelAvailable
from app.core.logging import error_info, log
from app.database.session import session_maker
from app.models import Message, ModelEntry, UsageRecord, User
from app.privacy.policy import (
    EUROPE_SURCHARGE,
    MAIL_PROVIDER,
    enforce,
    enforce_mail,
    enforce_pc,
    ollama_is_private,
    pc_ready,
    rules,
)
from app.providers import credit, ollama, pc_link
from app.providers.base import (
    ChatMessage,
    ChatRequest,
    Completed,
    ModelInfo,
    ProviderError,
    TextDelta,
    Thinking,
    ToolCall,
    ToolDefinition,
    Usage,
)
from app.providers.registry import get_providers, pc_known
from app.router.classifier import Analysis, estimate_tokens
from app.router.escalation import MAX_ESCALATIONS, MAX_OUTAGES, assess, escalate, provider_wide, publisher
from app.router.registry import load_models, refresh_registry
from app.router.selector import Constraints, Decision, Strategy, rejection, select
from app.services import short, warm

MIN_OUTPUT = 256
SIMPLE = 0.35  # complexité au plus : question courante, traduction, actualité, court texte
LIGHT = 0.6  # code courant compris : en dessous, une longue réflexion ferait surtout attendre
PROVIDER_NAMES = {"openrouter": "OpenRouter", "onemin": "1minAI", "mistral": "Mistral", "openai": "OpenAI",
                  "anthropic": "Anthropic", "gemini": "Gemini", "ollama": "Ollama"}  # fmt: skip
# Le PC d'abord. Une réponse courte garde le plus petit contexte, qui tient en entier sur une carte graphique de 8 Go.
LOCAL_ROOM = 1500
LOCAL_PATIENCE = 60.0  # le premier message charge le modèle et lit toutes les consignes
LOCAL_KINDS = ("chat", "memory", "summary")
SIMPLE_PROVIDERS = ("mistral", "openai")  # ordre du choix automatique


@dataclass(slots=True)
class CallContext:
    user_id: uuid.UUID
    privacy: str = "memory"
    strategy: Strategy = Strategy.BALANCED
    forced_model: str | None = None
    conversation_id: uuid.UUID | None = None
    mission_id: uuid.UUID | None = None
    agent: str = "assistant"
    kind: str = "chat"
    confirm_over_budget: bool = False
    prefer_fast: bool = False
    # Des données du PC font partie de l'envoi : seuls conviennent un fournisseur européen vérifié, un modèle local, ou un
    # fournisseur que l'utilisateur a accepté nommément. Aucun repli n'en sort.
    pc_data: bool = False
    pc_allowed: frozenset[str] = frozenset()
    # Des mails ou l'agenda font partie de l'envoi : Gemini en direct, et lui seul.
    mail_data: bool = False
    # La question porte sur eux, mais rien n'est encore lu : Gemini répond, et le Web reste permis jusqu'à la lecture.
    mail_asked: bool = False
    # « Le PC d'abord » : ce qui suit ne sert que si l'utilisateur a un modèle sur son PC.
    on_pc: bool = False  # question posée depuis le compagnon Windows
    documents: bool = False  # des documents ou des images font partie de l'envoi
    memories: str = ""  # souvenirs, tels qu'ils figurent dans les consignes
    online: str = ""  # service en ligne demandé pour cette réponse : son identifiant, ou « any »
    agreed: bool = False  # accord donné en nommant ce service : souvenirs, documents et données du PC peuvent partir
    paid: bool = False  # un modèle payant d'OpenRouter est accepté. Les crédits 1minAI n'ont pas besoin d'accord
    home: bool = False  # la demande porte sur la maison
    skip: frozenset[str] = frozenset()  # services déjà essayés en vain, à ne pas proposer
    guarded: bool = False  # la règle s'applique, posé par le routeur
    short: str = ""  # consignes raccourcies pour le modèle du PC, à la place des consignes complètes
    prefix: str = ""  # leur début, commun à toutes les questions


@dataclass(slots=True)
class Routed:
    decision: Decision


@dataclass(slots=True)
class Escalated:
    reason: str
    failed: ModelInfo
    decision: Decision
    partial: str


@dataclass(slots=True)
class CallCost:
    amount: Decimal | None
    status: str
    input_tokens: int
    output_tokens: int

    def public(self) -> dict[str, Any]:
        return {
            "cost_usd": float(self.amount) if self.amount is not None else None,
            "cost_status": self.status,
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
        }

    def plus(self, other: "CallCost | None") -> "CallCost":
        """Total de plusieurs appels : il n'est « confirmé » que si chacun l'est."""
        if other is None:
            return self
        known = self.amount is not None and other.amount is not None
        status = next(s for s in ("unknown", "estimated", self.status) if s in (self.status, other.status))
        return CallCost(
            (self.amount or Decimal(0)) + (other.amount or Decimal(0)) if known else None, status,
            self.input_tokens + other.input_tokens, self.output_tokens + other.output_tokens,
        )  # fmt: skip


@dataclass(slots=True)
class Result:
    text: str
    decision: Decision
    finish_reason: str
    cost: CallCost
    tool_calls: list[ToolCall] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)
    attempts: list[dict[str, Any]] = field(default_factory=list)
    suggestion: dict[str, str] | None = None


Event = Routed | TextDelta | Thinking | Escalated | Result


class CallFailed(AiraError):
    status, code = 502, "echec_modele"


# Après une panne, un fournisseur est écarté brièvement. Sans crédit, il l'est plus longtemps : voir `providers/credit.py`.
# OpenRouter n'est pas concerné : il réunit des hébergeurs indépendants.
_down: dict[str, float] = {}
DOWN_RETRY_SECONDS = 300
# Modèles d'un éditeur refusés pour ce compte, par début d'identifiant.
_refused: dict[str, float] = {}
REFUSED_RETRY_SECONDS = 3 * 3600


def retry_credits() -> None:
    """L'utilisateur vient de changer une clé ou d'actualiser ses modèles : chaque fournisseur mérite un nouvel essai."""
    credit.forget()
    _down.clear()
    _refused.clear()


# Secondes de silence acceptées : question simple, demande plus lourde, stratégie « Qualité maximale ».
LIGHT_PATIENCE, PATIENCE, QUALITY_PATIENCE = 10.0, 25.0, 45.0


# Délai avant le premier mot réellement constaté, par modèle, en millisecondes. Il complète tout de suite la médiane que
# le registre ne recalcule que toutes les six heures.
_observed: dict[str, int] = {}


def _observe(model: str, ms: int) -> None:
    _observed[model] = int((_observed[model] + ms) / 2) if model in _observed else ms


def _elsewhere(ctx: CallContext) -> bool:
    """Un autre modèle que celui du PC a le droit de répondre."""
    return ctx.kind == "chat" and not ctx.forced_model and not _private(ctx) and rules(ctx.privacy).external_models


def _private(ctx: CallContext) -> bool:
    """Rien ne part en ligne sans que l'utilisateur le demande, ou l'accepte. Les mails, eux, ne vont qu'à Gemini.

    Le reste passe seul du PC à 1minAI, puis aux modèles gratuits d'OpenRouter : choix de l'utilisateur, 31 décembre 2026."""
    return ctx.documents or ctx.pc_data or ctx.home or ctx.kind == "memory"


def _patience(
    ctx: CallContext, model: ModelInfo, analysis: Analysis, attempt: int, max_tokens: int, light: bool
) -> float | None:
    """Secondes de silence complet acceptées avant de passer le relais, ou None pour attendre sans limite."""
    if model.is_local and _elsewhere(ctx):
        return LOCAL_PATIENCE
    if (
        ctx.kind != "chat" or not ctx.prefer_fast or ctx.mission_id or ctx.forced_model or model.is_local
        or attempt >= MAX_ESCALATIONS or max_tokens > 8192  # un fichier peut n'arriver qu'une fois entièrement écrit
    ):  # fmt: skip
        return None
    if ctx.strategy == Strategy.QUALITY:
        return QUALITY_PATIENCE
    # Un long contexte se lit moins vite.
    return (LIGHT_PATIENCE if light else PATIENCE) + analysis.input_tokens / 4000


async def can_use_tools(model_id: str) -> bool:
    async with session_maker()() as db:
        entry = await db.get(ModelEntry, model_id)
    return entry is None or "tools" in entry.capabilities


def _simple(ctx: CallContext, analysis: Analysis) -> bool:
    return (
        ctx.kind == "chat" and ctx.mission_id is None and analysis.complexity <= SIMPLE and not analysis.needs_vision
        and not analysis.demanding and analysis.expected_output_tokens < 3000 and analysis.input_tokens < 20_000
    )  # fmt: skip


async def _local_first(user: User | None) -> bool:
    if not get_settings().local_first or not (user is None or user.settings.get("prefer_local", True)):
        return False
    async with session_maker()() as db:
        return await pc_known(db)


class NeedsOnline(AiraError):
    """Le PC ne peut pas répondre, et l'envoi en ligne demande un accord."""

    status, code = 409, "accord_en_ligne"


ASLEEP = "Le modèle de ton PC ne répond pas."
UNABLE = "Le modèle de ton PC ne sait pas traiter cette demande."
NOT_FREE = "Ni ton PC, ni 1minAI, ni un modèle gratuit d'OpenRouter ne peut traiter cette demande."


def named(provider: str, name: str) -> str:
    """Nom du service dans une demande d'accord. Celui d'OpenRouter couvre une dépense : il faut le dire."""
    return f"{name} (modèle payant)" if provider == "openrouter" else name


async def _ask_online(ctx: CallContext, analysis: Analysis, why: str) -> AiraError:
    if ctx.kind != "chat":
        return NoModelAvailable(ASLEEP, code="pc_eteint")
    try:
        provider, name = await provider_for(replace(ctx, online="any"), analysis)
    except AiraError:
        return NoModelAvailable(f"{why} Aucun autre service en ligne n'est prêt.", code="pc_eteint")
    name = named(provider, name)
    return NeedsOnline(f"{why} Envoyer {_what_leaves(ctx)} à {name} ?", details={"online": provider, "online_name": name})


async def _ask_next(ctx: CallContext, analysis: Analysis, model: ModelInfo, tried: set[str]) -> NeedsOnline | None:
    """Le relais automatique, ou le service accepté, a échoué : demande l'accord pour le suivant, s'il en reste un."""
    if not ctx.guarded or ctx.kind != "chat" or ctx.mission_id or ctx.forced_model or ctx.mail_data or ctx.mail_asked:
        return None
    # Ses modèles gratuits ont échoué : ceux qui sont payants restent à proposer.
    skip = tried if ctx.paid else tried - {"openrouter"}
    why = ASLEEP if model.is_local else f"{PROVIDER_NAMES.get(model.provider, model.provider)} n'a pas pu répondre."
    found = await _ask_online(replace(ctx, skip=frozenset(skip)), analysis, why)
    return found if isinstance(found, NeedsOnline) else None


def _what_leaves(ctx: CallContext) -> str:
    what = [w for w, sent in (("ta demande sur la maison", ctx.home),
                              ("des données de ton PC", ctx.pc_data), ("tes documents", ctx.documents),
                              ("tes souvenirs utiles", bool(ctx.memories))) if sent]  # fmt: skip
    return f"cette conversation, avec {' et '.join(what)}," if what else "cette conversation"


async def relay(ctx: CallContext, analysis: Analysis, tools: bool) -> Decision | None:
    """Le modèle du PC a échoué : service qui peut reprendre la demande sans rien demander, ou None."""
    if not ctx.guarded or ctx.online or ctx.forced_model or ctx.mail_data or ctx.mail_asked or _private(ctx):
        return None
    try:
        wanted = replace(analysis, needs_tools=tools)
        return (await _plan(replace(ctx, online="any"), wanted, _constraints(ctx)))[0]
    except AiraError:
        return None


async def second_opinion(ctx: CallContext, analysis: Analysis, tools: bool) -> tuple[str, dict[str, Any]] | None:
    """Le modèle du PC a échoué : question à poser pour confier la demande à un service en ligne, et ce qu'un « oui »
    autorise. Rien si aucun service n'en est capable, ou si les règles de la conversation l'interdisent."""
    if not ctx.guarded or ctx.online or ctx.conversation_id is None or ctx.forced_model or ctx.mail_data or ctx.mail_asked:
        return None
    try:
        provider, name = await provider_for(replace(ctx, online="any"), replace(analysis, needs_tools=tools))
        name = named(provider, name)
    except AiraError:
        return None
    text = f"Veux-tu que j'essaie avec {name} ? J'enverrais {_what_leaves(ctx).rstrip(',')}. Rien ne part sans ton « oui »."
    return text, {"id": provider, "name": name, "memories": bool(ctx.memories), "pc": ctx.pc_data}


async def _awake(models: list[ModelInfo]) -> list[ModelInfo]:
    """Retire les modèles du PC s'il est éteint. S'il vient d'être allumé, relit ce qu'il propose."""
    async with session_maker()() as db:
        pc = (await get_providers(db)).get("ollama")
        if not isinstance(pc, ollama.OllamaProvider) or not ollama_is_private() or not await pc.awake():
            return [m for m in models if not m.is_local]
        if any(m.is_local for m in models):
            return models
        try:
            async with asyncio.timeout(5):
                await refresh_registry(db, "ollama")
        except TimeoutError:
            return models
        return await load_models(db)


def _effort(model: ModelInfo, analysis: Analysis, strategy: Strategy) -> str | None:
    """Beaucoup de modèles réfléchissent au maximum par défaut, même pour dire bonjour."""
    if analysis.demanding or analysis.complexity > (SIMPLE if strategy == Strategy.QUALITY else LIGHT):
        return None
    return next((e for e in ("low", "none") if f"effort_{e}" in model.capabilities), None)


async def _plan(
    ctx: CallContext, analysis: Analysis, constraints: Constraints
) -> tuple[Decision, list[ModelInfo], list[ModelInfo]]:
    """Choisit un modèle en appliquant la politique de budget de l'utilisateur.

    Renvoie aussi les modèles en état de répondre, puis tous les modèles, y compris ceux mis de côté."""
    async with session_maker()() as db:
        models = await load_models(db)
        state = await billing.budget_state(db, ctx.user_id, ctx.conversation_id, ctx.mission_id)
        user = await db.get(User, ctx.user_id)
    ctx.guarded = rules(ctx.privacy).external_models and await _local_first(user)
    free = not (ctx.mission_id or ctx.forced_model or ctx.mail_data or ctx.mail_asked)
    if ctx.guarded and free and ctx.kind in LOCAL_KINDS:
        away = [m for m in models if not m.is_local]
        if ctx.online:
            # Un service nommé n'est jamais remplacé par un autre.
            models = away if ctx.online == "any" else [m for m in away if m.provider == ctx.online]
            models = [m for m in models if m.provider not in ctx.skip]
            constraints.relay = ctx.online == "any"
            constraints.free_only = not ctx.paid and ctx.online in ("any", "openrouter")
            if not models:
                name = PROVIDER_NAMES.get(ctx.online, "Le service en ligne")
                raise NoModelAvailable(f"{name} n'est pas prêt : vérifie sa clé dans les réglages.")
        else:
            here = [m for m in await _awake(models) if m.is_local]
            able = [m for m in here if rejection(m, analysis, Constraints()) is None]
            constraints.local_first = bool(able)
            constraints.relay = constraints.free_only = True
            if able:
                models = able if _private(ctx) else able + away
            elif _private(ctx) or (here and ctx.kind != "chat"):
                raise await _ask_online(ctx, analysis, UNABLE if here else ASLEEP)
            else:
                models = away
    for m in models:
        m.latency_ms = _observed.get(m.id, m.latency_ms)
    # Avant le choix du fournisseur des questions simples : sans crédit chez Mistral, OpenAI doit prendre sa place.
    now = time.monotonic()
    empty = _resting()
    forced = ctx.forced_model
    if ctx.mail_data or ctx.mail_asked:  # avant toute autre règle : aucune ne peut rouvrir ce choix
        models = [m for m in models if m.provider == MAIL_PROVIDER]
        if not models:
            raise NoModelAvailable(NO_GEMINI, code="gemini_requis")
        forced = forced if any(m.id == forced for m in models) else None
    everything = models
    if ctx.pc_data:
        ready, agreed = _for_pc(models, _confirmed(user), ctx.pc_allowed)
        everything = ready + agreed
        # Un fournisseur européen passe avant ceux acceptés au cas par cas.
        models = [m for m in ready if m.provider not in empty] or agreed or ready
        if not models:
            if ctx.guarded:
                raise await _ask_online(ctx, analysis, ASLEEP)
            raise NoModelAvailable(NO_PC_PROVIDER, code="aucun_fournisseur_europeen")
        # Un modèle imposé qui ne convient pas cède sa place : l'imposer n'est pas accepter cet envoi.
        forced = forced if any(m.id == forced for m in models) else None
    if empty and not forced:
        models = [m for m in models if m.provider not in empty] or models
    refused = tuple(p for p, since in _refused.items() if now - since < REFUSED_RETRY_SECONDS)
    if refused and not forced:
        models = [m for m in models if not m.id.startswith(refused)] or models
    if user and user.settings.get("prefer_onemin", True):
        constraints.prefer = "onemin"
    if _simple(ctx, analysis) and not constraints.no_retention:
        wanted = user.settings.get("simple_provider", "auto") if user else "auto"
        # Avec un modèle sur le PC, l'ordre est : PC, 1minAI, OpenRouter. Un fournisseur choisi exprès reste respecté.
        names = (() if ctx.guarded else SIMPLE_PROVIDERS) if wanted == "auto" else (wanted,)
        constraints.simple = next((n for n in names if any(m.provider == n for m in models)), None)
    if state.remaining is not None and not ctx.confirm_over_budget:
        constraints.max_cost = state.remaining
        if state.exhausted and rules(ctx.privacy).external_models:
            forced_local = any(m.id == forced and m.is_local for m in models)
            if state.policy == "local_only":
                constraints.local_only = True
            elif state.policy in ("block", "confirm") and not forced_local:
                raise budget_error(state)
    try:
        decision = select(models, analysis, ctx.strategy, constraints, forced)
    except NoModelAvailable as exc:
        if exc.code == "budget_insuffisant":
            raise budget_error(state) from exc
        if constraints.free_only and not constraints.local_only and ctx.kind == "chat":
            raise await _ask_online(ctx, analysis, NOT_FREE) from exc
        raise
    if constraints.max_cost is not None and not decision.model.is_local:
        cost = decision.estimated_cost
        if cost is None or cost > constraints.max_cost:  # possible seulement avec un modèle imposé
            if state.policy == "downgrade":
                try:
                    cheaper = select(models, analysis, ctx.strategy, constraints)
                except NoModelAvailable as exc:
                    raise budget_error(state) from exc
                cheaper.reasons.insert(0, f"Budget : « {decision.model.name} » remplacé par un modèle moins cher.")
                return cheaper, models, everything
            raise budget_error(state, unknown_price=cost is None)
    return decision, models, everything


async def conversation_pc(db: AsyncSession, conversation_id: uuid.UUID | None) -> tuple[bool, frozenset[str]]:
    """Une réponse écrite à partir du PC en contient des données : la règle vaut alors pour toute la conversation.

    Renvoie aussi les fournisseurs déjà acceptés dans cette conversation."""
    if conversation_id is None:
        return False, frozenset()
    q = select_rows(Message.meta).where(Message.conversation_id == conversation_id, Message.meta["pc_data"].as_boolean())
    metas = list((await db.execute(q)).scalars())
    return bool(metas), frozenset(p for m in metas for p in m.get("pc_allowed") or [])


async def conversation_mail(db: AsyncSession, conversation_id: uuid.UUID | None) -> bool:
    """Un résumé de mail en garde le contenu : la règle vaut alors pour toute la conversation."""
    if conversation_id is None:
        return False
    q = select_rows(Message.id).where(Message.conversation_id == conversation_id, Message.meta["mail_data"].as_boolean())
    return (await db.execute(q.limit(1))).first() is not None


NO_GEMINI = (
    "Cette conversation contient des mails ou ton agenda, réservés à Gemini en direct, et il n'est pas disponible. "
    "Ajoute ou vérifie la clé Google Gemini dans Modèles IA, ou continue dans une nouvelle conversation."
)
NO_PC_PROVIDER = (
    "Cette réponse contient des données de ton PC, réservées à un fournisseur européen, et aucun n'est disponible. "
    "Vérifie « Données du PC » dans Modèles IA, ou continue dans une nouvelle conversation."
)


def _resting() -> set[str]:
    """Fournisseurs mis de côté : compte sans crédit ou panne récente."""
    now = time.monotonic()
    return credit.empty() | {p for p, since in _down.items() if now - since < DOWN_RETRY_SECONDS}


def _confirmed(user: User | None) -> str:
    return user.settings.get("pc_provider", "none") if user else "none"


def _for_pc(
    models: list[ModelInfo], confirmed: str, agreed: frozenset[str] = frozenset()
) -> tuple[list[ModelInfo], list[ModelInfo]]:
    """Modèles autorisés à recevoir les données du PC : sans demander, puis ceux acceptés pour cette conversation."""
    ready = [m for m in models if pc_ready(m) and (m.is_local or m.provider == confirmed)]
    known = {m.id for m in ready}
    return [_european(m) for m in ready], [m for m in models if m.provider in agreed and m.id not in known]


def _european(m: ModelInfo) -> ModelInfo:
    if m.is_local or m.input_price is None or m.output_price is None:
        return m
    return replace(m, input_price=m.input_price * EUROPE_SURCHARGE, output_price=m.output_price * EUROPE_SURCHARGE)


async def compliant(ctx: CallContext, analysis: Analysis) -> ModelInfo | None:
    """Modèle qui recevrait les données du PC sans demander d'accord, ou None : il faut alors le demander."""
    async with session_maker()() as db:
        models = await load_models(db)
        user = await db.get(User, ctx.user_id)
    if ctx.online:
        models = [m for m in models if not m.is_local]
    elif await _local_first(user):
        models = await _awake(models)
    resting = _resting()
    ready = [m for m in _for_pc(models, _confirmed(user))[0] if m.provider not in resting]
    try:
        return select(ready, analysis, ctx.strategy, _constraints(ctx)).model
    except NoModelAvailable:
        return None


async def ready_for_pc(ctx: CallContext, analysis: Analysis) -> bool:
    """Les données du PC peuvent partir sans rien demander : fournisseur conforme, ou déjà accepté dans la conversation."""
    if await compliant(ctx, analysis):
        return True
    if not ctx.pc_allowed:
        return False
    held = replace(ctx, pc_data=True)
    try:
        return (await _plan(held, analysis, _constraints(held)))[0].model.provider in ctx.pc_allowed
    except NoModelAvailable:
        return False


async def provider_for(ctx: CallContext, analysis: Analysis) -> tuple[str, str]:
    """Fournisseur à nommer dans la demande d'accord : son identifiant, pour `pc_allowed`, et son nom affiché."""
    free = replace(ctx, pc_data=False, paid=True)
    model = (await _plan(free, analysis, _constraints(free)))[0].model
    return model.provider, PROVIDER_NAMES.get(model.provider, model.provider)


def _constraints(ctx: CallContext) -> Constraints:
    policy = rules(ctx.privacy)
    return Constraints(
        local_only=not policy.external_models, prefer_fast=ctx.prefer_fast, no_retention=policy.no_retention
    )


def budget_error(state: billing.BudgetState, unknown_price: bool = False) -> BudgetBlocked:
    scope = state.tightest()
    labels = {"monthly": "mensuel", "daily": "journalier", "conversation": "de la conversation",
              "mission": "de la mission"}  # fmt: skip
    label = labels.get(scope.name, "") if scope else ""
    text = (
        "Le tarif de ce modèle est inconnu alors qu'un budget est actif."
        if unknown_price
        else f"Le budget {label} ne permet pas cet appel payant."
    )
    code = "confirmation_budget" if state.policy == "confirm" else "budget_atteint"
    return BudgetBlocked(text, code=code, details=state.public())


async def _reserve(ctx: CallContext, model: ModelInfo, analysis: Analysis, max_tokens: int) -> tuple[uuid.UUID, int]:
    """Réserve le coût attendu et borne la sortie pour qu'elle ne puisse pas dépasser le budget."""
    async with session_maker()() as db, db.begin():
        await billing.lock_user_budget(db, ctx.user_id)
        state = await billing.budget_state(db, ctx.user_id, ctx.conversation_id, ctx.mission_id)
        remaining = None if ctx.confirm_over_budget or model.is_local else state.remaining
        if remaining is not None and model.priced:
            left = remaining - (model.cost(analysis.input_tokens, 0) or Decimal(0))
            if model.output_price:
                max_tokens = min(max_tokens, int(left / model.output_price)) if left > 0 else 0
            if max_tokens < MIN_OUTPUT:
                raise budget_error(state)
        try:
            record = await billing.reserve(
                db, user_id=ctx.user_id, model=model, input_tokens=analysis.input_tokens,
                output_tokens=min(analysis.expected_output_tokens, max_tokens), max_cost=remaining,
                conversation_id=ctx.conversation_id, mission_id=ctx.mission_id, agent=ctx.agent, kind=ctx.kind,
            )  # fmt: skip
        except BudgetBlocked as exc:
            raise budget_error(state) from exc
    return record, max_tokens


async def _settle(ctx: CallContext, analysis: Analysis, record: uuid.UUID, model: ModelInfo, **kw: Any) -> CallCost:
    async with session_maker()() as db, db.begin():
        r: UsageRecord = await billing.settle(db, record, model, **kw)
        amount = r.confirmed_cost if r.confirmed_cost is not None else r.estimated_cost
        cost = CallCost(None if r.status == "unknown" else Decimal(amount), r.status, r.input_tokens, r.output_tokens)
    if rules(ctx.privacy).observability:
        telemetry.record_generation(
            model=model.id, agent=ctx.agent, task=analysis.task.value, input_tokens=cost.input_tokens,
            output_tokens=cost.output_tokens, cost_usd=float(cost.amount or 0), cost_status=cost.status,
            latency_ms=kw.get("latency_ms"), success=kw["success"],
        )  # fmt: skip
    return cost


async def run(
    ctx: CallContext,
    messages: list[ChatMessage],
    analysis: Analysis,
    tools: list[ToolDefinition] | None = None,
    *,
    json_mode: bool = False,
    max_tokens: int = 8192,
    optional_tools: bool = False,
) -> AsyncIterator[Event]:
    """`optional_tools` : les outils ne sont proposés qu'aux modèles qui savent s'en servir, sans écarter les autres."""
    policy = rules(ctx.privacy)
    # Le comptage du routeur porte sur la demande ; ici on compte ce qui part vraiment.
    sent = sum(estimate_tokens(m.content) + 1200 * len(m.images) for m in messages)
    sent += sum(estimate_tokens(t.description + str(t.parameters)) for t in tools or [])
    sent += sum(estimate_tokens(str(c.arguments)) for m in messages for c in m.tool_calls)
    analysis.input_tokens = max(sent, 1)
    analysis.needs_tools = bool(tools) and not optional_tools
    analysis.needs_json = analysis.needs_json or json_mode
    constraints = _constraints(ctx)
    clock = time.monotonic()
    decision, models, everything = await _plan(ctx, analysis, constraints)
    yield Routed(decision)

    attempts: list[dict[str, Any]] = []
    for attempt in range(MAX_OUTAGES + 1):
        model = decision.model
        enforce(ctx.privacy, model)
        room = min(max_tokens, model.max_output or max_tokens)
        if model.is_local and constraints.local_first:
            room = min(room, max(LOCAL_ROOM, analysis.expected_output_tokens * 3 // 2))
        record, allowed = await _reserve(ctx, model, analysis, room)
        async with session_maker()() as db:
            provider = (await get_providers(db)).get(model.provider)
            user = await db.get(User, ctx.user_id) if ctx.pc_data else None
        if ctx.mail_data or ctx.mail_asked:
            enforce_mail(model)
        if ctx.pc_data:
            enforce_pc(model, _confirmed(user), ctx.pc_allowed)
        text, usage, done = "", None, None
        error: ProviderError | None = None
        started, first_token, heard, first_text = time.monotonic(), None, False, None
        settled = unread = False
        try:
            if provider is None:
                raise ProviderError(model.provider, "auth")
            if ctx.pc_data and pc_ready(model) and model.provider == _confirmed(user):
                provider = provider.in_europe()
            usable = tools if tools and "tools" in model.capabilities else []
            effort = _effort(model, analysis, ctx.strategy)
            if model.is_local and constraints.local_first and "effort_none" in model.capabilities:
                effort = "none"  # à 50 tokens par seconde, une longue réflexion prendrait des minutes
            outgoing = messages
            if model.is_local and constraints.local_first:
                usable = [replace(t, parameters=short.slim(t.parameters)) for t in usable]
                if ctx.short and messages[0].role == "system":
                    outgoing = [replace(messages[0], content=ctx.short), *messages[1:]]
                    if ctx.prefix and not attempt:
                        unread = await warm.remember(
                            ctx.user_id, model.model_id, ctx.prefix, usable, warm.place(ctx.on_pc)
                        )
            if ctx.guarded and ctx.memories and not model.is_local and not ctx.agreed:
                # Les souvenirs restent à la maison tant que leur envoi n'est pas accepté.
                outgoing = [replace(m, content=m.content.replace(ctx.memories, "")) if m.role == "system" else m
                            for m in messages]  # fmt: skip
            request = ChatRequest(model.model_id, outgoing, usable, allowed, json_mode, policy.no_retention, effort)
            rest = len(ctx.short) - len(ctx.prefix) + sum(len(m.content) for m in messages[1:])
            if unread and rest > warm.LONG_REST and isinstance(provider, ollama.OllamaProvider) and provider.fits(request):
                await warm.read(provider, model.model_id, ctx.prefix, usable)
                started = time.monotonic()
            patience = _patience(ctx, model, analysis, attempt, max_tokens, effort is not None)
            async with aclosing(provider.stream_chat(request)) as stream:  # type: ignore[type-var]
                while True:
                    try:
                        async with asyncio.timeout(None if heard else patience):
                            ev = await anext(stream)
                    except StopAsyncIteration:
                        break
                    except TimeoutError:
                        _observed[model.id] = int((patience or 0) * 1000)
                        if not model.is_local:
                            constraints.prefer = None  # un autre modèle du même fournisseur risque d'être aussi lent
                        raise ProviderError(model.provider, "slow") from None
                    if isinstance(ev, Thinking):
                        if not heard:
                            yield ev
                        heard = True
                        continue
                    heard = True
                    if first_token is None:
                        first_token = int((time.monotonic() - started) * 1000)
                    if isinstance(ev, TextDelta):
                        if first_text is None:
                            first_text = first_token
                        text += ev.text
                        yield ev
                    elif isinstance(ev, Usage):
                        usage = ev
                    else:
                        done = ev
        except ProviderError as exc:
            error = exc
            if exc.kind == "credits":
                credit.refused(model.provider)
            elif exc.kind == "forbidden":
                _refused[publisher(model.id)] = time.monotonic()
            elif provider_wide(exc) and not model.is_local:
                _down[model.provider] = time.monotonic()
            elif model.is_local:
                url = get_settings().ollama_base_url or pc_link.URL
                ollama.lost(url, 120 if exc.kind == "slow" else ollama.DOWN_SECONDS)
        except (asyncio.CancelledError, GeneratorExit):
            # Interruption par l'utilisateur : la dépense déjà engagée est tout de même comptée.
            settled = True
            spawn(
                _settle(ctx, analysis, record, model, usage=usage, success=True, latency_ms=first_token,
                        produced_chars=len(text))
            )  # fmt: skip
            raise
        except Exception as exc:
            log.error("reponse_fournisseur_illisible", provider=model.provider, **error_info(exc))
            error = ProviderError(model.provider, "unavailable")
        finally:
            if not settled:
                cost = await _settle(
                    ctx, analysis, record, model, usage=usage, success=error is None, latency_ms=first_token,
                    produced_chars=len(text), billable=error is None or bool(text) or error.kind == "slow",
                )  # fmt: skip

        done = done or Completed("error")
        reason = error.user_message if error else assess(text, done.finish_reason, analysis)
        if reason is None and first_text is not None:
            _observe(model.id, first_text)
            credit.accepted(model.provider)
        now = time.monotonic()
        # Du choix du modèle à sa dernière lettre : `wait_ms` s'arrête au premier mot.
        waited = None if first_text is None else int((started - clock) * 1000) + first_text
        attempts.append(
            {"model": model.id, "reason": reason, "wait_ms": waited, "ms": int((now - clock) * 1000), **cost.public()}
        )
        clock = now
        if reason is None:
            alt = decision.alternative
            suggestion = {"id": alt.id, "name": alt.name} if alt and done.finish_reason == "length" else None
            yield Result(text, decision, done.finish_reason, cost, done.tool_calls, done.extra, attempts, suggestion)
            return

        log.warning("modele_insuffisant", model=model.id, attempt=attempt, kind=error.kind if error else "qualite",
                    **({"cause": error.cause} if error else {}),
                    ms=attempts[-1]["ms"])  # fmt: skip
        constraints.max_cost = await _remaining(ctx)
        # Un fournisseur hors service n'use pas les essais : Aira les parcourt tous avant de renoncer.
        limit = MAX_OUTAGES if error and (provider_wide(error) or error.kind == "forbidden") else MAX_ESCALATIONS
        nxt = None
        if attempt < limit:
            nxt = escalate(models, model, analysis, ctx.strategy, constraints, error)
            if nxt is None and error:  # dernier recours : ceux mis de côté se sont peut-être rétablis
                nxt = escalate(everything, model, analysis, ctx.strategy, constraints, error)
        if nxt is None or ctx.forced_model:
            # Modèle imposé : on propose un remplaçant, on ne le substitue pas.
            if text.strip() and error is None:
                proposal = {"id": nxt.model.id, "name": nxt.model.name} if nxt else None
                yield Result(text, decision, done.finish_reason, cost, done.tool_calls, done.extra, attempts, proposal)
                return
            if model.is_local and ctx.guarded and _private(ctx) and not ctx.forced_model:
                raise await _ask_online(ctx, analysis, ASLEEP if error else UNABLE)
            tried = {str(a["model"]).split(":")[0] for a in attempts}
            if asking := await _ask_next(ctx, analysis, model, tried):
                raise asking
            raise CallFailed(
                _explain(attempts, model, str(reason)),
                details={
                    "alternative": {"id": nxt.model.id, "name": nxt.model.name} if nxt else None,
                    "partial": text,
                    "attempts": attempts,
                },
            )
        nxt.reasons.insert(0, f"Relais de « {model.name} » : {reason}")
        yield Escalated(reason, model, nxt, text)
        decision = nxt


def _explain(attempts: list[dict[str, Any]], model: ModelInfo, reason: str) -> str:
    """Le dernier échec seul induirait en erreur quand plusieurs fournisseurs ont été essayés."""
    failures = {PROVIDER_NAMES.get(p := a["model"].split(":")[0], p): a["reason"] for a in attempts}
    if len(failures) < 2:
        return f"{model.name} : {reason}"
    return "Aucun fournisseur n'a pu répondre. " + " ".join(f"{name} : {why}" for name, why in failures.items())


async def _remaining(ctx: CallContext) -> Decimal | None:
    if ctx.confirm_over_budget:
        return None
    async with session_maker()() as db:
        return (await billing.budget_state(db, ctx.user_id, ctx.conversation_id, ctx.mission_id)).remaining


async def complete(ctx: CallContext, messages: list[ChatMessage], analysis: Analysis, **kw: Any) -> Result:
    """Variante sans streaming, pour les agents et les tâches de fond."""
    result = None
    async for ev in run(ctx, messages, analysis, **kw):
        if isinstance(ev, Result):
            result = ev
    if result is None:
        raise CallFailed("Le modèle n'a renvoyé aucun résultat.")
    return result
