"""Registre dynamique : modèles, tarifs et capacités lus auprès des fournisseurs."""

import asyncio
import json
import re
from dataclasses import replace
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.logging import error_info, log
from app.models import ModelEntry, UsageRecord
from app.providers.base import ModelInfo, ProviderError
from app.providers.openai_compatible import NO_TOOLS, OneMinProvider, OpenRouterProvider
from app.providers.registry import ALL_PROVIDERS, get_providers, http_client

OPENROUTER_PREFIX = {
    "anthropic": "anthropic", "openai": "openai", "gemini": "google", "mistral": "mistralai", "onemin": None,
}  # fmt: skip


@lru_cache
def profiles() -> dict[str, Any]:
    path = get_settings().model_profiles_path
    if not path.exists():
        return {"quality": [], "exclude": []}
    raw = json.loads(path.read_text())
    return {
        "quality": [(re.compile(p, re.I), float(v)) for p, v in raw.get("quality", [])],
        "exclude": [re.compile(p, re.I) for p in raw.get("exclude", [])],
    }


def normalize_id(model_id: str) -> str:
    """« claude-opus-4-5-20251101 » et « anthropic/claude-opus-4.5 » désignent le même modèle."""
    name = model_id.split("/")[-1].split(":")[0].lower().replace(".", "-")
    return re.sub(r"-(20\d{6}|20\d\d-\d\d-\d\d|latest)$", "", name)


def finalize(models: list[ModelInfo], catalog: list[ModelInfo]) -> list[ModelInfo]:
    """Complète tarifs et qualité. `catalog` : modèles OpenRouter, seule source publique de prix par API."""
    prof = profiles()
    models = [m for m in models if m.is_local or not any(p.search(m.model_id) for p in prof["exclude"])]
    best = max((m.quality for m in catalog if m.quality_source == "benchmark"), default=0)
    best_code = max((m.coding_quality or 0 for m in catalog), default=0)
    # Les variantes (« :free », « :extended ») ont leurs propres tarifs : elles ne décrivent pas le modèle.
    plain = [m for m in reversed(catalog) if ":" not in m.model_id]
    index = {f"{m.model_id.split('/')[0]}/{normalize_id(m.model_id)}": m for m in plain}
    by_name = {normalize_id(m.model_id): m for m in plain}  # 1minAI réunit des modèles de tous les éditeurs

    for m in models:
        if m.is_local:
            continue
        ref = m
        if m.provider != "openrouter":
            org, key = OPENROUTER_PREFIX[m.provider], normalize_id(m.model_id)
            found = index.get(f"{org}/{key}") if org else by_name.get(key)
            if found:
                ref = found
                m.input_price, m.output_price = found.input_price, found.output_price
                m.price_source = "catalogue_openrouter"
                m.capabilities = m.capabilities or set(found.capabilities)
                m.capabilities |= {c for c in found.capabilities if c.startswith("effort_") or c == "thinks"}
                m.modalities |= found.modalities
                m.context_window = m.context_window or found.context_window
                m.max_output = m.max_output or found.max_output
                m.reasoning_level = m.reasoning_level or found.reasoning_level
                m.quality_source = found.quality_source
                if m.provider == "onemin":
                    m.name, m.price_source = found.name, "equivalent_openrouter"
                    OneMinProvider.restrict(m)
                elif m.provider == "openai" and NO_TOOLS.search(m.model_id):
                    m.capabilities.discard("tools")
        raw_q, raw_c = ref.quality, ref.coding_quality
        if ref.quality_source == "benchmark" and best > 0:
            m.quality = round(raw_q / best, 3)
        else:
            m.quality_source = "heuristique"
            m.quality = next((v for p, v in prof["quality"] if p.search(m.model_id)), 0.45)
        m.coding_quality = round(raw_c / best_code, 3) if raw_c and best_code else None
    return models


async def public_catalog(listed: dict[str, list[ModelInfo]]) -> list[ModelInfo]:
    """Copie du catalogue OpenRouter. Il est public : ses tarifs servent même sans compte OpenRouter."""
    models = listed.get("openrouter")
    if models is None and get_settings().public_price_catalog and any(n in OPENROUTER_PREFIX for n in listed):
        try:
            source = OpenRouterProvider(get_settings().openrouter_base_url, None, http_client())
            models = await source.list_models()
        except Exception as exc:
            log.warning("catalogue_tarifs_indisponible", **error_info(exc))
    return [replace(m) for m in models or []]


async def refresh_registry(db: AsyncSession, only: str | None = None) -> dict[str, dict[str, Any]]:
    """Interroge chaque fournisseur configuré, ou `only`. Une panne réseau ne détruit pas les données connues."""
    providers = await get_providers(db)
    report: dict[str, dict[str, Any]] = {}
    listed: dict[str, list[ModelInfo]] = {}
    wanted = [only] if only else ALL_PROVIDERS
    names = [n for n in wanted if n in providers]
    # Ensemble : sur une connexion difficile, les attentes de chaque fournisseur s'additionnaient.
    # Trois à la fois : au démarrage d'une petite machine, tout lancer ensemble ferait dépasser les délais.
    limit = asyncio.Semaphore(3)

    async def listing(name: str) -> list[ModelInfo]:
        async with limit:
            return await providers[name].list_models()

    answers = await asyncio.gather(*(listing(n) for n in names), return_exceptions=True)
    found = dict(zip(names, answers, strict=True))
    for name in wanted:
        if name not in found:
            await db.execute(update(ModelEntry).where(ModelEntry.provider == name).values(available=False))
            report[name] = {"configured": False, "ok": False, "models": 0}
            continue
        answer = found[name]
        if isinstance(answer, ProviderError):
            report[name] = {"configured": True, "ok": False, "models": 0, "error": answer.user_message,
                            "cause": answer.cause}  # fmt: skip
            # Ollama injoignable ou clé refusée : ces modèles ne sont réellement pas utilisables.
            if name == "ollama" or answer.kind == "auth":
                await db.execute(update(ModelEntry).where(ModelEntry.provider == name).values(available=False))
        elif isinstance(answer, Exception):
            log.error("registre_fournisseur_illisible", provider=name, **error_info(answer))
            report[name] = {"configured": True, "ok": False, "models": 0, "error": "Réponse inattendue.",
                            "cause": type(answer).__name__}  # fmt: skip
        elif isinstance(answer, BaseException):
            raise answer
        else:
            listed[name] = answer
            report[name] = {"configured": True, "ok": True, "models": len(answer)}

    catalog = await public_catalog(listed)
    now = datetime.now(UTC)
    for name, models in listed.items():
        ready = finalize(models, catalog)
        rows: dict[bool, list[dict[str, Any]]] = {True: [], False: []}  # avec ou sans tarif
        for m in ready:
            values: dict[str, Any] = {
                "provider": m.provider, "model_id": m.model_id, "name": m.name[:260],
                "capabilities": sorted(m.capabilities), "modalities": sorted(m.modalities),
                "context_window": m.context_window, "max_output": m.max_output,
                "reasoning_level": m.reasoning_level, "quality": m.quality,
                "coding_quality": m.coding_quality, "quality_source": m.quality_source,
                "available": True, "is_local": m.is_local, "released_at": m.released_at, "updated_at": now,
            }  # fmt: skip
            if m.input_price is not None or m.is_local:
                values |= {
                    "input_price": m.input_price, "output_price": m.output_price,
                    "price_source": m.price_source, "price_updated_at": now,
                }  # fmt: skip
            rows["price_source" in values].append({"id": m.id, "enabled": True, **values})
        for group in rows.values():
            for i in range(0, len(group), 100):  # par lots : un aller-retour par modèle prenait des secondes
                stmt = insert(ModelEntry).values(group[i : i + 100])
                fresh = {k: stmt.excluded[k] for k in group[0] if k not in ("id", "enabled")}
                await db.execute(stmt.on_conflict_do_update(index_elements=["id"], set_=fresh))
        report[name]["models"] = len(ready)
        seen = [m.id for m in ready]
        await db.execute(
            update(ModelEntry)
            .where(ModelEntry.provider == name, ModelEntry.id.not_in(seen))
            .values(available=False)
        )
    await _update_latency(db)
    await db.commit()
    return report


async def _update_latency(db: AsyncSession) -> None:
    """Latence observée (médiane des 7 derniers jours) plutôt que supposée."""
    rows = await db.execute(
        select(UsageRecord.model, func.percentile_cont(0.5).within_group(UsageRecord.latency_ms))
        .where(
            UsageRecord.latency_ms.is_not(None),
            UsageRecord.success,
            UsageRecord.created_at > func.now() - func.make_interval(0, 0, 0, 7),
        )
        .group_by(UsageRecord.model)
    )
    for model, latency in rows.all():
        await db.execute(update(ModelEntry).where(ModelEntry.id == model).values(latency_ms=int(latency)))


def to_info(e: ModelEntry) -> ModelInfo:
    return ModelInfo(
        provider=e.provider, model_id=e.model_id, name=e.name, capabilities=set(e.capabilities),
        modalities=set(e.modalities), input_price=e.input_price, output_price=e.output_price,
        price_source=e.price_source, context_window=e.context_window, max_output=e.max_output,
        reasoning_level=e.reasoning_level, quality=e.quality, coding_quality=e.coding_quality,
        quality_source=e.quality_source, latency_ms=e.latency_ms, available=e.available, enabled=e.enabled,
        is_local=e.is_local, released_at=e.released_at,
    )  # fmt: skip


async def load_models(db: AsyncSession) -> list[ModelInfo]:
    rows = (await db.execute(select(ModelEntry).where(ModelEntry.available, ModelEntry.enabled))).scalars()
    return [to_info(r) for r in rows]


async def registry_age_minutes(db: AsyncSession) -> float | None:
    latest = (await db.execute(select(func.max(ModelEntry.updated_at)))).scalar()
    return (datetime.now(UTC) - latest).total_seconds() / 60 if latest else None
