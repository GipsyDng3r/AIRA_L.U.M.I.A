"""Choix du modèle : fonctions pures, sans base de données ni réseau."""

import math
from dataclasses import dataclass, field
from decimal import Decimal
from enum import StrEnum
from typing import Any

from app.core.errors import NoModelAvailable
from app.providers.base import ModelInfo
from app.router.classifier import LABELS, Analysis


class Strategy(StrEnum):
    ECONOMY = "economy"
    BALANCED = "balanced"
    QUALITY = "quality"


STRATEGY_LABELS = {
    Strategy.ECONOMY: "Économique",
    Strategy.BALANCED: "Équilibré",
    Strategy.QUALITY: "Qualité maximale",
}
# (adéquation, coût, vitesse, qualité brute)
WEIGHTS = {
    Strategy.ECONOMY: (0.35, 0.55, 0.10, 0.0),
    Strategy.BALANCED: (0.50, 0.25, 0.10, 0.15),
    Strategy.QUALITY: (0.20, 0.03, 0.02, 0.75),
}


SLOW_MS = 8000  # au-delà, un fournisseur préféré perd sa priorité dans une conversation

# 1minAI conserve les échanges, et Mistral ne l'évite que sur dossier accepté pour tout le compte : incompatible avec
# le mode incognito.
RETAINING = {"onemin", "mistral"}


@dataclass(slots=True)
class Constraints:
    local_only: bool = False
    max_cost: Decimal | None = None  # reste du budget, None = illimité
    prefer_fast: bool = False
    exclude: set[str] = field(default_factory=set)
    min_quality: float = 0.0
    no_retention: bool = False
    prefer: str | None = None  # fournisseur dont les crédits passent avant les autres
    local_first: bool = False  # le PC répond d'abord ; sinon, le choix se fait comme sans lui
    simple: str | None = None  # fournisseur choisi pour les questions simples, qui passe avant tout
    relay: bool = False  # le PC ne suffit pas : 1minAI, puis OpenRouter, puis les autres, dans cet ordre strict
    free_only: bool = False  # sans accord, seuls les crédits 1minAI et les modèles gratuits d'OpenRouter servent


@dataclass(slots=True)
class Decision:
    model: ModelInfo
    strategy: Strategy
    analysis: Analysis
    reasons: list[str]
    estimated_cost: Decimal | None
    alternative: ModelInfo | None = None
    forced: bool = False
    considered: int = 0

    def public(self) -> dict[str, Any]:
        return {
            "model": self.model.id,
            "model_name": self.model.name,
            "provider": self.model.provider,
            "is_local": self.model.is_local,
            "forced": self.forced,
            "strategy": self.strategy.value,
            "task": self.analysis.task.value,
            "task_label": LABELS[self.analysis.task],
            "complexity": self.analysis.complexity,
            "reasons": self.reasons,
            "estimated_cost": float(self.estimated_cost) if self.estimated_cost is not None else None,
            "alternative": {"id": self.alternative.id, "name": self.alternative.name}
            if self.alternative
            else None,
            "considered": self.considered,
        }


def task_quality(m: ModelInfo, a: Analysis) -> float:
    return m.coding_quality if a.needs_code and m.coding_quality else m.quality


def delay(m: ModelInfo) -> int | None:
    """Attente avant le premier mot, en millisecondes : constatée, sinon présumée longue si le modèle réfléchit d'office."""
    if m.latency_ms is None and "thinks" in m.capabilities and not {"effort_low", "effort_none"} & m.capabilities:
        return 12_000
    return m.latency_ms


def costless(m: ModelInfo) -> bool:
    """Modèle distant gratuit."""
    return not m.is_local and m.priced and not m.input_price and not m.output_price


def _in_turn(pool: list[ModelInfo], c: Constraints) -> list[ModelInfo]:
    """Modèles du premier service capable de répondre. Le choix entre eux suit ensuite la demande, comme d'habitude."""
    order = [c.simple, c.prefer, "openrouter", "onemin"]
    for provider in dict.fromkeys(p for p in order if p):
        if found := [m for m in pool if m.provider == provider]:
            return found
    return pool


def rejection(m: ModelInfo, a: Analysis, c: Constraints) -> str | None:
    """Raison pour laquelle un modèle ne peut pas traiter la demande, ou None."""
    if not m.available or not m.enabled:
        return "indisponible ou désactivé"
    if m.id in c.exclude:
        return "déjà essayé"
    if c.local_only and not m.is_local:
        return "non local"
    if c.no_retention and m.provider in RETAINING:
        return "ce fournisseur conserve les échanges, ce que le mode incognito exclut"
    if c.free_only and not m.is_local and m.provider not in ("onemin", c.simple):
        if m.provider != "openrouter" or not costless(m):
            return "payant, ce qui demande un accord"
        if c.no_retention:
            return "un modèle gratuit réutilise souvent les échanges, ce que le mode incognito exclut"
    if a.needs_vision and "vision" not in m.capabilities:
        return "ne lit pas les images"
    if a.needs_tools and "tools" not in m.capabilities:
        return "n'utilise pas d'outils"
    if m.context_window and a.input_tokens + a.expected_output_tokens > m.context_window * 0.95:
        return "fenêtre de contexte trop petite"
    if c.max_cost is not None and not m.is_local:
        cost = m.cost(a.input_tokens, a.expected_output_tokens)
        if cost is None:
            return "tarif inconnu alors qu'un budget est actif"
        if cost > c.max_cost:
            return "dépasse le budget restant"
    return None


def select(
    models: list[ModelInfo],
    analysis: Analysis,
    strategy: Strategy,
    constraints: Constraints | None = None,
    forced_model: str | None = None,
) -> Decision:
    c = constraints or Constraints()
    if forced_model:
        m = next((x for x in models if x.id == forced_model), None)
        if m is None:
            raise NoModelAvailable("Le modèle choisi n'est plus dans le registre.", code="modele_inconnu")
        why = rejection(m, analysis, Constraints(local_only=c.local_only, no_retention=c.no_retention))
        if why:
            raise NoModelAvailable(
                f"« {m.name} » ne peut pas traiter cette demande : {why}.", code="modele_inadapte"
            )
        return Decision(
            m, strategy, analysis, ["Modèle imposé par l'utilisateur."],
            m.cost(analysis.input_tokens, analysis.expected_output_tokens), forced=True, considered=1,
        )  # fmt: skip

    pool = [
        m
        for m in models
        if rejection(m, analysis, c) is None
        and task_quality(m, analysis) > c.min_quality
        and (m.priced or strategy == Strategy.QUALITY)
        # Un modèle distant gratuit réutilise souvent les données : il ne sert que sur choix explicite, ou en relais du PC.
        and (c.free_only or not costless(m))
    ]
    if c.relay and not (c.local_first and any(m.is_local for m in pool)):
        pool = _in_turn(pool, c)
    hurried = c.prefer_fast and strategy != Strategy.QUALITY

    def prompt_enough(m: ModelInfo) -> bool:
        return not hurried or (delay(m) or 0) <= SLOW_MS

    chosen = [m for m in pool if c.simple and m.provider == c.simple and prompt_enough(m)]
    # Sans évaluation publique, un modèle distant peut être spécialisé (extraction, modération…) : on ne le choisit
    # seul que faute de mieux. Il reste disponible sur choix explicite.
    if any(not m.is_local and m.quality_source == "benchmark" for m in pool):
        pool = [m for m in pool if m.is_local or m.quality_source == "benchmark"]
    if not pool:
        if c.local_only:
            raise NoModelAvailable(
                "Aucun modèle local adapté n'est disponible. Vérifie qu'Ollama est démarré et qu'un modèle "
                "compatible est installé.", code="aucun_modele_local",
            )  # fmt: skip
        blocked = c.max_cost is not None and any(
            rejection(m, analysis, Constraints(exclude=c.exclude, no_retention=c.no_retention)) is None for m in models
        )
        if blocked:
            raise NoModelAvailable("Aucun modèle ne tient dans le budget restant.", code="budget_insuffisant")
        raise NoModelAvailable(
            "Aucun modèle disponible ne convient. Configure un fournisseur puis actualise le registre."
        )

    need = 0.3 + 0.6 * analysis.complexity
    preferred = False
    at_home = [m for m in pool if c.local_first and m.is_local]
    if at_home:
        pool, chosen = at_home, []
    elif chosen:
        pool = [m for m in chosen if m.quality_source == "benchmark"] or chosen
    elif c.prefer and any(m.provider != c.prefer for m in pool):
        # Ses crédits d'abord, sauf si aucun de ses modèles n'est au niveau de la demande.
        target = min(need, max(task_quality(m, analysis) for m in pool)) - 0.05
        able = [m for m in pool if m.provider == c.prefer and task_quality(m, analysis) >= target and prompt_enough(m)]
        preferred = bool(able)
        pool = able or pool
    costs = {
        m.id: float(m.cost(analysis.input_tokens, analysis.expected_output_tokens) or 0) for m in pool
    }
    # Échelle logarithmique plancher 0,00001 $ : en dessous, l'écart de prix n'a plus d'intérêt.
    logs = {k: math.log10(max(v, 1e-5)) for k, v in costs.items()}
    low, high = min(logs.values()), max(logs.values())
    # Une question simple ne justifie pas le modèle le plus cher du fournisseur choisi.
    w_fit, w_cost, w_speed, w_quality = WEIGHTS[Strategy.BALANCED if chosen else strategy]
    if c.prefer_fast:
        w_speed += 0.05 if strategy == Strategy.QUALITY else 0.25

    def score(m: ModelInfo) -> float:
        q = task_quality(m, analysis)
        fit = 1.0 if q >= need else max(0.0, 1 - 2.2 * (need - q) / need)
        cheap = 1.0 if high == low else 1 - (logs[m.id] - low) / (high - low)
        wait = delay(m)
        speed = 0.5 if wait is None else 1 / (1 + wait / 2500)
        bonus = 0.04 if analysis.needs_reasoning and "reasoning" in m.capabilities else 0
        bonus += 0.02 if analysis.needs_json and "json" in m.capabilities else 0
        return w_fit * fit + w_cost * cheap + w_speed * speed + w_quality * q + bonus

    ranked = sorted(pool, key=lambda m: (-score(m), costs[m.id], m.id))
    best = ranked[0]
    q = task_quality(best, analysis)
    better = [m for m in ranked[1:] if task_quality(m, analysis) > q + 0.03]
    alternative = better[0] if better else (ranked[1] if len(ranked) > 1 else None)

    reasons = [
        f"Tâche reconnue : {LABELS[analysis.task]} (complexité {round(analysis.complexity * 100)} %).",
        f"Stratégie {STRATEGY_LABELS[strategy]} : meilleur score parmi {len(pool)} modèle(s) compatible(s).",
    ]
    if chosen:
        reasons.append("Question simple : confiée au fournisseur réservé à cet usage (réglable dans Modèles IA).")
    if at_home:
        reasons.append("Ton PC répond en premier (réglable dans Modèles IA).")
    if preferred:
        reasons.append("Tes crédits 1minAI sont utilisés en premier (réglable dans Modèles IA).")
    if analysis.signals:
        reasons.append("Indices : " + ", ".join(analysis.signals) + ".")
    if q < need:
        reasons.append("Aucun modèle compatible n'atteint le niveau visé ; c'est le meilleur compromis.")
    if c.relay and not at_home:
        reasons.append("Relais du PC : 1minAI d'abord, puis OpenRouter.")
    if c.local_only:
        reasons.append("Mode 100 % local : seuls les modèles Ollama ont été considérés.")
    elif c.max_cost is not None:
        reasons.append("Le budget restant a limité les candidats.")
    cost = best.cost(analysis.input_tokens, analysis.expected_output_tokens)
    return Decision(best, strategy, analysis, reasons, cost, alternative, considered=len(pool))
