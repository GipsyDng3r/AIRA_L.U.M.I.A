"""Recherche hybride : sens (pgvector) et mots (plein texte PostgreSQL), fusionnés par rang."""

import uuid
from typing import Any

from sqlalchemy import ColumnElement, Text, cast, func, select
from sqlalchemy.dialects.postgresql import TSQUERY
from sqlalchemy.ext.asyncio import AsyncSession

from app.billing.service import budget_state
from app.core.config import get_settings
from app.core.logging import log
from app.models import UsageRecord
from app.privacy.policy import ollama_is_private
from app.providers.base import ProviderError
from app.providers.registry import get_providers
from app.router.classifier import estimate_tokens

RRF_K = 60
MAX_DISTANCE = 0.75  # au-delà, la proximité de sens n'est que du bruit


def semantic_available(external_allowed: bool) -> bool:
    s = get_settings()
    local = bool(s.local_embedding_model and s.ollama_base_url)
    return local or (external_allowed and s.embedding_provider != "none" and bool(s.embedding_model))


async def embed(
    db: AsyncSession, user_id: uuid.UUID, texts: list[str], *, external_allowed: bool
) -> tuple[str, list[list[float]]] | None:
    """Vectorise, ou renvoie None si aucun modèle autorisé ne répond : la recherche reste alors lexicale."""
    s = get_settings()
    external = external_allowed and s.embedding_provider != "none" and s.embedding_model
    if external:
        provider_name, model = s.embedding_provider, s.embedding_model
    elif s.local_embedding_model and s.ollama_base_url and ollama_is_private():
        provider_name, model = "ollama", s.local_embedding_model
    else:
        return None
    if provider_name != "ollama" and (await budget_state(db, user_id)).exhausted:
        return None
    provider = (await get_providers(db)).get(provider_name)
    if provider is None:
        return None
    vectors: list[list[float]] = []
    try:
        for i in range(0, len(texts), 64):
            vectors += await provider.embed(model, texts[i : i + 64])
    except (ProviderError, KeyError) as exc:
        log.warning("embeddings_indisponibles", provider=provider_name, error_type=type(exc).__name__)
        return None
    db.add(
        UsageRecord(
            user_id=user_id, kind="embedding", agent="indexation", provider=provider_name,
            model=f"{provider_name}:{model}", input_tokens=sum(estimate_tokens(t) for t in texts),
            status="local" if provider_name == "ollama" else "unknown",
        )
    )  # fmt: skip
    return f"{provider_name}:{model}", vectors


async def hybrid_search(
    db: AsyncSession,
    entity: Any,
    user_id: uuid.UUID,
    query: str,
    *,
    filters: list[ColumnElement[bool]],
    external_allowed: bool,
    limit: int = 8,
) -> list[tuple[Any, float]]:
    scope = [entity.user_id == user_id, *filters]
    ranks: dict[uuid.UUID, float] = {}

    # Un seul terme commun suffit ; ts_rank départage. plainto_tsquery neutralise la syntaxe de la requête.
    raw = func.plainto_tsquery("french", query[:2000])
    ts = cast(func.replace(cast(raw, Text), "&", "|"), TSQUERY)
    vector = func.to_tsvector("french", entity.content)
    rows = await db.execute(
        select(entity.id)
        .where(*scope, vector.op("@@")(ts))
        .order_by(func.ts_rank(vector, ts).desc())
        .limit(limit * 3)
    )
    for rank, (rid,) in enumerate(rows.all()):
        ranks[rid] = ranks.get(rid, 0) + 1 / (RRF_K + rank)

    embedded = await embed(db, user_id, [query[:4000]], external_allowed=external_allowed)
    if embedded:
        name, (qvec,) = embedded
        # MATERIALIZED : le filtre par modèle s'applique avant la distance, sinon les dimensions divergent.
        same = (
            select(entity.id, entity.embedding)
            .where(*scope, entity.embedding_model == name)
            .cte("same_model")
            .prefix_with("MATERIALIZED")
        )
        dist = same.c.embedding.cosine_distance(qvec)
        rows = await db.execute(
            select(same.c.id).where(dist < MAX_DISTANCE).order_by(dist).limit(limit * 3)
        )
        for rank, (rid,) in enumerate(rows.all()):
            ranks[rid] = ranks.get(rid, 0) + 1 / (RRF_K + rank)

    top = sorted(ranks.items(), key=lambda kv: -kv[1])[:limit]
    if not top:
        return []
    found = {
        o.id: o for o in (await db.execute(select(entity).where(entity.id.in_([t[0] for t in top])))).scalars()
    }
    return [(found[i], score) for i, score in top if i in found]
