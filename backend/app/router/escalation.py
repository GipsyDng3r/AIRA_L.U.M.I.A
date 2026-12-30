"""Détection d'une réponse insuffisante et choix d'un modèle plus capable, sans boucle infinie."""

import json
import re

import httpx

from app.core.errors import NoModelAvailable
from app.providers.base import ModelInfo, ProviderError
from app.router.classifier import Analysis
from app.router.selector import Constraints, Decision, Strategy, select, task_quality

MAX_ESCALATIONS = 2
MAX_OUTAGES = 6  # chaque fournisseur hors service laisse la place au suivant
# Une clé refusée ou un crédit épuisé condamne tout le fournisseur, pas seulement le modèle.
PROVIDER_WIDE = {"auth", "credits"}


def publisher(model: str) -> str:
    """« openrouter:mistralai/mistral-5-nano » donne « openrouter:mistralai/ » ; ailleurs, le modèle seul."""
    return model.rsplit("/", 1)[0] + "/" if "/" in model else model


def provider_wide(error: ProviderError) -> bool:
    """Vrai si changer de modèle chez ce fournisseur ne servirait à rien."""
    if error.kind in PROVIDER_WIDE:
        return True
    # OpenRouter réunit des hébergeurs indépendants : seule une connexion impossible le condamne tout entier.
    if error.provider == "openrouter":
        return error.kind == "unavailable" and isinstance(error.__cause__, httpx.TransportError)
    return error.kind in ("unavailable", "slow")


def extract_json(text: str) -> object | None:
    """Lit un objet JSON même s'il est entouré de texte ou de balises Markdown."""
    text = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", text.strip())
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    start = min((i for i in (text.find("{"), text.find("[")) if i >= 0), default=-1)
    if start < 0:
        return None
    try:
        return json.JSONDecoder().raw_decode(text[start:])[0]
    except json.JSONDecodeError:
        return None


def assess(text: str, finish_reason: str, analysis: Analysis) -> str | None:
    """Renvoie le motif d'insuffisance, ou None si la réponse est exploitable."""
    if finish_reason == "refusal":
        return "le modèle a refusé de répondre"
    if finish_reason == "tool_calls":
        return None
    if not text.strip():
        return "réponse vide"
    if analysis.needs_json and "{" not in text and "[" not in text:
        return "aucune donnée structurée dans la réponse"
    tail = text[-600:]
    if len(tail) == 600 and tail[-60:].strip() and tail.count(tail[-60:]) >= 5:
        return "réponse répétitive"
    return None


def escalate(
    models: list[ModelInfo],
    failed: ModelInfo,
    analysis: Analysis,
    strategy: Strategy,
    constraints: Constraints,
    error: ProviderError | None = None,
) -> Decision | None:
    exclude = constraints.exclude | {failed.id}
    if error and error.kind in PROVIDER_WIDE:
        constraints.prefer = None if constraints.prefer == failed.provider else constraints.prefer
        exclude |= {m.id for m in models if m.provider == failed.provider}
    if error and error.kind == "forbidden":
        exclude |= {m.id for m in models if m.id.startswith(publisher(failed.id))}
    if error and error.kind == "context" and failed.context_window:
        exclude |= {m.id for m in models if (m.context_window or 0) <= failed.context_window}
    others = {m.id for m in models if m.provider == failed.provider}
    elsewhere = error is not None and error.kind not in PROVIDER_WIDE and provider_wide(error)
    if elsewhere and not failed.is_local:  # PC éteint : les crédits 1minAI gardent leur priorité
        constraints.prefer = None
    constraints.exclude, constraints.simple = exclude, None  # le relais se cherche partout
    # Insuffisance de qualité : viser plus haut. Panne : un équivalent suffit.
    floor = task_quality(failed, analysis) + 0.02 if error is None else 0.0
    # On essaie d'abord un autre fournisseur en ligne.
    remote = any(m.provider != failed.provider and not m.is_local for m in models)
    tries = [(floor, exclude | others)] if elsewhere and remote else []
    for minimum, excluded in [*tries, (floor, exclude), (0.0, exclude)]:
        try:
            return select(
                models, analysis, strategy,
                Constraints(constraints.local_only, constraints.max_cost, constraints.prefer_fast,
                            excluded, minimum, constraints.no_retention, constraints.prefer),
            )  # fmt: skip
        except NoModelAvailable:
            continue
    return None
