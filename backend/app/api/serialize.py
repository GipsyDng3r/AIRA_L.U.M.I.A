from decimal import Decimal
from typing import Any

from app.models import Approval, Conversation, Document, Memory, Message, Mission, MissionEvent, ModelEntry


def pick(o: Any, *names: str) -> dict[str, Any]:
    out = {}
    for n in names:
        v = getattr(o, n)
        out[n] = float(v) if isinstance(v, Decimal) else v
    return out


def conversation(c: Conversation) -> dict[str, Any]:
    return pick(
        c, "id", "title", "project_id", "privacy_mode", "operating_mode", "strategy", "forced_model", "budget_usd",
        "context", "pinned", "archived", "created_at", "updated_at",
    )  # fmt: skip


def message(m: Message) -> dict[str, Any]:
    return pick(m, "id", "role", "content", "status", "attachments", "meta", "created_at")


def memory(m: Memory) -> dict[str, Any]:
    return {
        **pick(m, "id", "category", "content", "source", "sensitivity", "status", "local_only", "project_id",
               "created_at", "updated_at"),
        "semantic": m.embedding_model is not None,
    }  # fmt: skip


def document(d: Document) -> dict[str, Any]:
    return pick(
        d, "id", "name", "kind", "mime", "size", "status", "char_count", "project_id", "conversation_id",
        "local_only", "stored", "created_at",
    )  # fmt: skip


def mission(m: Mission, spent: float | None = None) -> dict[str, Any]:
    return {
        **pick(m, "id", "title", "objective", "mode", "privacy_mode", "strategy", "forced_model", "status", "control",
               "plan", "limits", "budget_usd", "estimated_cost", "steps", "model_calls", "active_seconds",
               "current_agent", "report", "error", "conversation_id", "project_id", "require_plan_approval",
               "created_at", "updated_at", "finished_at"),
        "spent_usd": spent,
    }  # fmt: skip


def event(e: MissionEvent) -> dict[str, Any]:
    return pick(e, "id", "kind", "agent", "summary", "data", "created_at")


def approval(a: Approval) -> dict[str, Any]:
    return pick(a, "id", "mission_id", "kind", "tool", "risk", "args", "status", "note", "created_at", "decided_at")


def model(m: ModelEntry) -> dict[str, Any]:
    out = pick(
        m, "id", "provider", "model_id", "name", "capabilities", "modalities", "price_source", "price_updated_at",
        "context_window", "max_output", "reasoning_level", "quality", "coding_quality", "quality_source",
        "latency_ms", "available", "enabled", "is_local", "released_at",
    )  # fmt: skip
    # Prix affichés par million de tokens, l'unité habituelle des fournisseurs.
    out["input_per_million"] = float(m.input_price * 1_000_000) if m.input_price is not None else None
    out["output_per_million"] = float(m.output_price * 1_000_000) if m.output_price is not None else None
    return out
