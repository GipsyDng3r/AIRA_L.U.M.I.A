"""Budgets, réservations et coûts. Un coût estimé n'est jamais présenté comme confirmé."""

import calendar
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import BudgetBlocked
from app.models import BudgetAlert, BudgetPolicy, Conversation, Mission, UsageRecord
from app.providers.base import ModelInfo, Usage

THRESHOLDS = (50, 75, 90, 100)
EFFECTIVE_COST = func.coalesce(UsageRecord.confirmed_cost, UsageRecord.estimated_cost)


def month_start(now: datetime | None = None) -> datetime:
    return (now or datetime.now(UTC)).replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def day_start(now: datetime | None = None) -> datetime:
    return (now or datetime.now(UTC)).replace(hour=0, minute=0, second=0, microsecond=0)


@dataclass(slots=True)
class Scope:
    name: str  # monthly | daily | conversation | mission
    period: str
    limit: Decimal
    spent: Decimal

    @property
    def remaining(self) -> Decimal:
        return max(Decimal(0), self.limit - self.spent)


@dataclass(slots=True)
class BudgetState:
    scopes: list[Scope] = field(default_factory=list)
    policy: str = "block"

    @property
    def remaining(self) -> Decimal | None:
        return min((s.remaining for s in self.scopes), default=None)

    @property
    def exhausted(self) -> bool:
        return self.remaining is not None and self.remaining <= 0

    def tightest(self) -> Scope | None:
        return min(self.scopes, key=lambda s: s.remaining, default=None)

    def public(self) -> dict[str, Any]:
        return {
            "policy": self.policy,
            "remaining_usd": float(self.remaining) if self.remaining is not None else None,
            "scopes": [
                {
                    "scope": s.name, "limit_usd": float(s.limit), "spent_usd": float(s.spent),
                    "percent": round(float(s.spent / s.limit * 100), 1) if s.limit else 100.0,
                }
                for s in self.scopes
            ],
        }  # fmt: skip


async def spent(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    since: datetime | None = None,
    conversation_id: uuid.UUID | None = None,
    mission_id: uuid.UUID | None = None,
) -> Decimal:
    q = select(func.coalesce(func.sum(EFFECTIVE_COST), 0)).where(UsageRecord.user_id == user_id)
    if since:
        q = q.where(UsageRecord.created_at >= since)
    if conversation_id:
        q = q.where(UsageRecord.conversation_id == conversation_id)
    if mission_id:
        q = q.where(UsageRecord.mission_id == mission_id)
    return Decimal((await db.execute(q)).scalar_one())


async def budget_state(
    db: AsyncSession,
    user_id: uuid.UUID,
    conversation_id: uuid.UUID | None = None,
    mission_id: uuid.UUID | None = None,
) -> BudgetState:
    policy = await db.get(BudgetPolicy, user_id)
    state = BudgetState(policy=policy.on_limit if policy else "block")
    now = datetime.now(UTC)
    if policy and policy.monthly_usd is not None:
        s = await spent(db, user_id, since=month_start(now))
        state.scopes.append(Scope("monthly", now.strftime("%Y-%m"), policy.monthly_usd, s))
    if policy and policy.daily_usd is not None:
        s = await spent(db, user_id, since=day_start(now))
        state.scopes.append(Scope("daily", now.strftime("%Y-%m-%d"), policy.daily_usd, s))
    if conversation_id:
        conv = await db.get(Conversation, conversation_id)
        limit = conv.budget_usd if conv and conv.budget_usd is not None else None
        limit = limit if limit is not None else (policy.conversation_usd if policy else None)
        if limit is not None:
            s = await spent(db, user_id, conversation_id=conversation_id)
            state.scopes.append(Scope("conversation", str(conversation_id), limit, s))
    if mission_id:
        mission = await db.get(Mission, mission_id)
        limit = mission.budget_usd if mission and mission.budget_usd is not None else None
        limit = limit if limit is not None else (policy.mission_usd if policy else None)
        if limit is not None:
            s = await spent(db, user_id, mission_id=mission_id)
            state.scopes.append(Scope("mission", str(mission_id), limit, s))
    return state


async def lock_user_budget(db: AsyncSession, user_id: uuid.UUID) -> None:
    """Sérialise « vérifier puis réserver » pour un utilisateur jusqu'à la fin de la transaction."""
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"), {"k": f"budget:{user_id}"})


async def reserve(
    db: AsyncSession,
    *,
    user_id: uuid.UUID,
    model: ModelInfo,
    input_tokens: int,
    output_tokens: int,
    max_cost: Decimal | None,
    conversation_id: uuid.UUID | None = None,
    mission_id: uuid.UUID | None = None,
    agent: str = "assistant",
    kind: str = "chat",
) -> uuid.UUID:
    """Immobilise le coût estimé avant l'appel. Les tarifs appliqués sont figés sur la ligne."""
    estimate = model.cost(input_tokens, output_tokens)
    if max_cost is not None and not model.is_local and (estimate is None or estimate > max_cost):
        raise BudgetBlocked("Le budget restant ne couvre pas cet appel.")
    record = UsageRecord(
        id=uuid.uuid4(), user_id=user_id, conversation_id=conversation_id, mission_id=mission_id,
        agent=agent, kind=kind, provider=model.provider, model=model.id, input_tokens=input_tokens,
        output_tokens=0, estimated_cost=estimate or Decimal(0), status="reserved",
        input_price=model.input_price, output_price=model.output_price,
    )  # fmt: skip
    db.add(record)
    await db.flush()
    return record.id


async def settle(
    db: AsyncSession,
    record_id: uuid.UUID,
    model: ModelInfo,
    usage: Usage | None,
    *,
    success: bool,
    latency_ms: int | None = None,
    produced_chars: int = 0,
    billable: bool = True,
) -> UsageRecord:
    """Remplace la réservation par le coût confirmé, ou à défaut par une estimation étiquetée."""
    r = await db.get_one(UsageRecord, record_id)
    r.success, r.latency_ms = success, latency_ms
    if usage and (usage.input_tokens or usage.output_tokens):
        r.input_tokens, r.output_tokens = usage.input_tokens, usage.output_tokens
    elif not billable:
        r.input_tokens = r.output_tokens = 0
    else:
        r.output_tokens = int(produced_chars / 3.3)
    if model.is_local:
        r.status, r.estimated_cost, r.confirmed_cost = "local", Decimal(0), Decimal(0)
    elif usage and usage.cost is not None:
        r.status, r.confirmed_cost = "confirmed", usage.cost
        r.estimated_cost = model.cost(r.input_tokens, r.output_tokens) or usage.cost
    else:
        cost = model.cost(r.input_tokens, r.output_tokens)
        r.status = "estimated" if cost is not None else "unknown"
        r.estimated_cost = cost or Decimal(0)
    await db.flush()
    await raise_alerts(db, r.user_id, r.conversation_id, r.mission_id)
    return r


async def raise_alerts(
    db: AsyncSession, user_id: uuid.UUID, conversation_id: uuid.UUID | None, mission_id: uuid.UUID | None
) -> None:
    state = await budget_state(db, user_id, conversation_id, mission_id)
    for s in state.scopes:
        percent = s.spent / s.limit * 100 if s.limit > 0 else Decimal(100)
        for t in THRESHOLDS:
            if percent >= t:
                await db.execute(
                    insert(BudgetAlert)
                    .values(id=uuid.uuid4(), user_id=user_id, scope=s.name, period=s.period, threshold=t,
                            spent=s.spent, limit_usd=s.limit)
                    .on_conflict_do_nothing()
                )  # fmt: skip


async def release_stale_reservations(db: AsyncSession, older_than: timedelta = timedelta(minutes=30)) -> int:
    """Après un arrêt brutal, une réservation orpheline devient une estimation (prudent)."""
    rows = (
        await db.execute(
            select(UsageRecord).where(
                UsageRecord.status == "reserved", UsageRecord.created_at < datetime.now(UTC) - older_than
            )
        )
    ).scalars().all()  # fmt: skip
    for r in rows:
        r.status, r.success = "estimated", False
    return len(rows)


async def usage_summary(db: AsyncSession, user_id: uuid.UUID, days: int = 30) -> dict[str, Any]:
    now = datetime.now(UTC)
    since = day_start(now) - timedelta(days=days - 1)
    base = (UsageRecord.user_id == user_id, UsageRecord.created_at >= since)
    cols = (
        func.count(), func.coalesce(func.sum(UsageRecord.input_tokens), 0),
        func.coalesce(func.sum(UsageRecord.output_tokens), 0), func.coalesce(func.sum(EFFECTIVE_COST), 0),
        func.coalesce(func.sum(UsageRecord.confirmed_cost), 0),
        func.count().filter(UsageRecord.status == "unknown"),
    )  # fmt: skip

    def row(r: Any, offset: int = 0) -> dict[str, Any]:
        n, i, o, total, confirmed, unknown = r[offset : offset + 6]
        return {
            "calls": n, "input_tokens": int(i), "output_tokens": int(o), "cost_usd": float(total),
            "confirmed_usd": float(confirmed), "estimated_usd": float(total - confirmed),
            "unknown_price_calls": unknown,
        }  # fmt: skip

    async def grouped(column: Any) -> list[dict[str, Any]]:
        q = select(column, *cols).where(*base).group_by(column).order_by(func.sum(EFFECTIVE_COST).desc())
        return [{"key": str(r[0]), **row(r, 1)} for r in (await db.execute(q)).all()]

    total = row((await db.execute(select(*cols).where(*base))).one())
    day = func.date_trunc("day", UsageRecord.created_at, "UTC")
    by_day = {d["key"][:10]: d for d in await grouped(day)}
    series = []
    for i in range(days):
        key = (since + timedelta(days=i)).date().isoformat()
        d = by_day.get(key)
        series.append(
            {
                "date": key,
                "cost_usd": d["cost_usd"] if d else 0,
                "input_tokens": d["input_tokens"] if d else 0,
                "output_tokens": d["output_tokens"] if d else 0,
            }
        )
    month = await spent(db, user_id, since=month_start(now))
    elapsed = (now - month_start(now)).total_seconds() / 86400
    length = calendar.monthrange(now.year, now.month)[1]
    return {
        "days": days,
        "total": total,
        "series": series,
        "by_provider": await grouped(UsageRecord.provider),
        "by_model": await grouped(UsageRecord.model),
        "by_agent": await grouped(UsageRecord.agent),
        "month": {
            "spent_usd": float(month),
            # Prolongation linéaire : peu fiable en tout début de mois, d'où l'indicateur.
            "forecast_usd": float(month) / max(elapsed, 1) * length,
            "forecast_reliable": elapsed >= 5,
        },
        "budget": (await budget_state(db, user_id)).public(),
    }
