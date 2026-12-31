"""Mémoire, modèles, coûts et outils."""

import json
import re
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated, Any, cast

from fastapi import APIRouter, Query, Response
from pydantic import TypeAdapter
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.api import serialize as ser
from app.api.conversations import check_project, owned
from app.api.deps import AdminUser, CurrentUser, Db
from app.billing import service as billing
from app.core.config import get_settings
from app.core.errors import AiraError, Conflict, NotFound
from app.core.security import encrypt_secret
from app.memory import service as memories
from app.memory.search import semantic_available
from app.models import (
    AuditLog,
    BudgetAlert,
    BudgetPolicy,
    McpServer,
    Memory,
    ModelEntry,
    ProviderCredential,
    ToolPermission,
)  # fmt: skip
from app.privacy.policy import PrivacyMode, ollama_is_private, rules
from app.providers.registry import ALL_PROVIDERS, CLOUD, get_providers, pc_known, stored_credentials
from app.router.classifier import classify
from app.router.registry import load_models, refresh_registry, registry_age_minutes
from app.router.selector import Constraints, Strategy
from app.router.selector import select as select_model
from app.schemas.api import (
    BudgetIn,
    CredentialIn,
    McpServerIn,
    McpServerPatch,
    MemoryImportIn,
    MemoryIn,
    MemoryPatch,
    ModelPatch,
    PermissionIn,
    RouteIn,
    SoftwareNoteIn,
    VoiceIn,
)  # fmt: skip
from app.services import images, llm, voice
from app.tools import weather
from app.tools.base import DEFAULT_POLICY, user_policies
from app.tools.mcp import all_tools, discover

router = APIRouter()

# --- Voix ---------------------------------------------------------------------------------------------


@router.post("/voice", tags=["voix"])
async def say(body: VoiceIn, user: CurrentUser, db: Db) -> Response:
    sound = await voice.say(db, user, body.text, body.conversation_id)
    return Response(sound, media_type="audio/pcm", headers={"X-Sample-Rate": str(voice.RATE)})


# --- Mémoire -----------------------------------------------------------------------------------------


@router.get("/memories", tags=["mémoire"])
async def list_memories(
    user: CurrentUser, db: Db, category: str | None = None, status: str = "active", q: str = ""
) -> dict[str, Any]:
    if q.strip():
        found = await memories.search_memories(db, user.id, q, limit=30, privacy="local")
        await db.commit()
        items = [m for m in found if not category or m.category == category]
    else:
        query = select(Memory).where(Memory.user_id == user.id, Memory.status == status)
        if category:
            query = query.where(Memory.category == category)
        items = list((await db.execute(query.order_by(Memory.updated_at.desc()).limit(500))).scalars())
    return {"items": [ser.memory(m) for m in items], "semantic": semantic_available(True)}


@router.post("/memories", status_code=201, tags=["mémoire"])
async def create_memory(body: MemoryIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    await check_project(db, user.id, body.project_id)
    m = await memories.create_memory(db, user.id, **body.model_dump())
    await db.commit()
    await db.refresh(m)
    return ser.memory(m)


@router.get("/memories/export", tags=["mémoire"])
async def export_memories(user: CurrentUser, db: Db) -> dict[str, Any]:
    rows = (await db.execute(select(Memory).where(Memory.user_id == user.id))).scalars()
    return {"format": "aira-memories-v1", "memories": [ser.memory(m) for m in rows]}


@router.post("/memories/import", tags=["mémoire"])
async def import_memories(body: MemoryImportIn, user: CurrentUser, db: Db) -> dict[str, int]:
    keep = {"category", "content", "sensitivity", "local_only"}
    items = TypeAdapter(list[MemoryIn]).validate_python(
        [{k: v for k, v in m.items() if k in keep} for m in body.memories]
    )
    known = set((await db.execute(select(Memory.content).where(Memory.user_id == user.id))).scalars())
    fresh = [i for i in items if i.content not in known]
    for i in fresh:
        await memories.create_memory(db, user.id, source="import", **i.model_dump())
    await db.commit()
    return {"imported": len(fresh), "skipped": len(items) - len(fresh)}


@router.get("/memories/software", tags=["mémoire"])
async def list_software_notes(user: CurrentUser, db: Db) -> dict[str, Any]:
    return {"items": await memories.software_notes(db, user.id)}


@router.put("/memories/software", tags=["mémoire"])
async def save_software_note(body: SoftwareNoteIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    m = await memories.save_software_note(db, user.id, body.app, body.note, replace=body.replace)
    await db.commit()
    await db.refresh(m)
    return ser.memory(m)


@router.patch("/memories/{memory_id}", tags=["mémoire"])
async def patch_memory(memory_id: uuid.UUID, body: MemoryPatch, user: CurrentUser, db: Db) -> dict[str, Any]:
    m = await memories.get_memory(db, user.id, memory_id)
    changes = body.model_dump(exclude_unset=True)
    if any(v is None and k != "project_id" for k, v in changes.items()):
        raise AiraError("Une valeur obligatoire est vide.")
    await check_project(db, user.id, changes.get("project_id"))
    for k, v in changes.items():
        setattr(m, k, v)
    if changes.keys() & {"content", "sensitivity", "local_only"}:
        await memories.index_memory(db, m)
    await db.commit()
    await db.refresh(m)
    return ser.memory(m)


@router.delete("/memories/{memory_id}", status_code=204, tags=["mémoire"])
async def delete_memory(memory_id: uuid.UUID, user: CurrentUser, db: Db) -> None:
    await db.delete(await memories.get_memory(db, user.id, memory_id))
    await db.commit()


# --- Modèles et fournisseurs -------------------------------------------------------------------------


@router.get("/models", tags=["modèles"])
async def list_models(user: CurrentUser, db: Db, include_unavailable: bool = False) -> dict[str, Any]:
    q = select(ModelEntry).order_by(ModelEntry.is_local.desc(), ModelEntry.quality.desc(), ModelEntry.name)
    if not include_unavailable:
        q = q.where(ModelEntry.available)
    rows = list((await db.execute(q)).scalars())
    return {
        "items": [ser.model(m) for m in rows],
        "local_ready": ollama_is_private() and any(m.is_local and m.available and m.enabled for m in rows),
        "age_minutes": await registry_age_minutes(db),
    }


@router.get("/image-models", tags=["modèles"])
async def image_models(_: CurrentUser) -> list[dict[str, Any]]:
    """Modèles d'images proposés, avec leur prix estimé du moment."""
    return await images.catalog()


@router.post("/models/refresh", tags=["modèles"])
async def refresh_models(_: AdminUser, db: Db) -> dict[str, Any]:
    llm.retry_credits()
    return await refresh_registry(db)


@router.patch("/models/{model_id:path}", tags=["modèles"])
async def patch_model(model_id: str, body: ModelPatch, _: AdminUser, db: Db) -> dict[str, Any]:
    m = await db.get(ModelEntry, model_id)
    if m is None:
        raise NotFound("Modèle introuvable.")
    m.enabled = body.enabled
    await db.commit()
    return ser.model(m)


@router.post("/router/preview", tags=["modèles"])
async def preview(body: RouteIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    """Explique le choix du routeur sans appeler de modèle."""
    state = await billing.budget_state(db, user.id)
    limits = Constraints(local_only=not rules(body.privacy).external_models, max_cost=state.remaining)
    decision = select_model(
        await load_models(db), classify(body.prompt), Strategy(body.strategy), limits, body.forced_model
    )
    return decision.public()


@router.get("/providers", tags=["modèles"])
async def providers(user: CurrentUser, db: Db) -> list[dict[str, Any]]:
    configured, stored = await get_providers(db), await stored_credentials(db)
    counts: dict[str, int] = {}
    for p in (await db.execute(select(ModelEntry.provider).where(ModelEntry.available))).scalars():
        counts[p] = counts.get(p, 0) + 1
    return [
        {
            "name": n, "configured": n in configured, "models": counts.get(n, 0), "is_local": n == "ollama",
            "source": "interface" if n in stored else "serveur" if n in configured else None,
        }
        for n in ALL_PROVIDERS
    ]  # fmt: skip


@router.put("/providers/{name}/credential", status_code=204, tags=["modèles"])
async def set_credential(name: str, body: CredentialIn, admin: AdminUser, db: Db) -> None:
    """La clé est chiffrée et n'est jamais renvoyée par l'API."""
    if name not in CLOUD:
        raise NotFound("Fournisseur inconnu.")
    value = encrypt_secret(body.value.strip())
    await db.execute(
        insert(ProviderCredential)
        .values(provider=name, encrypted_value=value)
        .on_conflict_do_update(index_elements=["provider"], set_={"encrypted_value": value, "updated_at": datetime.now(UTC)})
    )
    db.add(AuditLog(user_id=admin.id, action="cle_fournisseur_enregistree", target=name, data={}))
    await db.commit()
    llm.retry_credits()


@router.delete("/providers/{name}/credential", status_code=204, tags=["modèles"])
async def delete_credential(name: str, admin: AdminUser, db: Db) -> None:
    if row := await db.get(ProviderCredential, name):
        await db.delete(row)
        db.add(AuditLog(user_id=admin.id, action="cle_fournisseur_supprimee", target=name, data={}))
        await db.commit()


@router.get("/weather", tags=["outils"])
async def weather_now(user: CurrentUser, place: Annotated[str, Query(max_length=120)] = "") -> dict[str, Any]:
    """Temps présent dans une ville, à défaut celle de l'utilisateur. `code` suit la table météo de l'OMM."""
    wanted = place.strip() or user.settings.get("city") or ""
    if not wanted:
        raise weather.UnknownPlace("Aucune ville n'est indiquée.")
    return await weather.current(wanted)


@router.get("/privacy/status", tags=["confidentialité"])
async def privacy_status(user: CurrentUser, db: Db) -> dict[str, Any]:
    local = [m for m in await load_models(db) if m.is_local]
    s = get_settings()
    reason = None
    if not await pc_known(db):
        reason = "Aucun PC n'est relié. Ouvre le compagnon Windows avec le compte administrateur, Ollama lancé."
    elif not ollama_is_private():
        reason = "L'adresse Ollama n'est pas privée ou ne répond pas."
    elif not local:
        reason = "Aucun modèle local n'est installé ou le registre n'a pas été actualisé."
    return {
        "local": {"ready": reason is None, "reason": reason, "models": [m.name for m in local]},
        "observability": bool(s.langfuse_public_key),
        "semantic_search": semantic_available(True),
        "local_semantic_search": semantic_available(False),
        "modes": [m.value for m in PrivacyMode],
    }


# --- Coûts -------------------------------------------------------------------------------------------


@router.get("/usage", tags=["coûts"])
async def usage(user: CurrentUser, db: Db, days: int = 30) -> dict[str, Any]:
    return await billing.usage_summary(db, user.id, min(max(days, 1), 365))


@router.get("/budget", tags=["coûts"])
async def get_budget(user: CurrentUser, db: Db) -> dict[str, Any]:
    p = await db.get(BudgetPolicy, user.id) or BudgetPolicy(on_limit="block")
    fields = ("monthly_usd", "daily_usd", "conversation_usd", "mission_usd", "on_limit")
    return {**ser.pick(p, *fields), "state": (await billing.budget_state(db, user.id)).public()}


@router.put("/budget", tags=["coûts"])
async def put_budget(body: BudgetIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    p = await db.get(BudgetPolicy, user.id)
    if p is None:
        p = BudgetPolicy(user_id=user.id)
        db.add(p)
    for k, v in body.model_dump().items():
        setattr(p, k, cast(Decimal | None, v))
    db.add(AuditLog(user_id=user.id, action="budget_modifie", data={}))
    await db.commit()
    return await get_budget(user, db)


@router.get("/alerts", tags=["coûts"])
async def alerts(user: CurrentUser, db: Db) -> list[dict[str, Any]]:
    q = select(BudgetAlert).where(BudgetAlert.user_id == user.id, BudgetAlert.acknowledged.is_(False))
    rows = (await db.execute(q.order_by(BudgetAlert.created_at.desc(), BudgetAlert.threshold.desc()))).scalars()
    return [ser.pick(a, "id", "scope", "period", "threshold", "spent", "limit_usd", "created_at") for a in rows]


@router.post("/alerts/{alert_id}/ack", status_code=204, tags=["coûts"])
async def ack_alert(alert_id: uuid.UUID, user: CurrentUser, db: Db) -> None:
    (await owned(db, BudgetAlert, user.id, alert_id, "Alerte")).acknowledged = True
    await db.commit()


# --- Outils et MCP -----------------------------------------------------------------------------------


@router.get("/tools", tags=["outils"])
async def tools(user: CurrentUser, db: Db) -> list[dict[str, Any]]:
    policies = await user_policies(db, user.id)
    out = []
    for t in (await all_tools(db, user.id)).values():
        effective = "ask" if t.risk == "high" and policies.get(t.name) != "deny" else policies.get(t.name)
        out.append(
            {
                "name": t.name, "label": t.label, "description": t.description, "parameters": t.parameters,
                "permissions": t.permissions, "risk": t.risk, "conditions": t.conditions, "external": t.external,
                "agents": sorted(t.agents or []), "unavailable": t.unavailable(),
                "policy": effective or DEFAULT_POLICY[t.risk], "mcp": t.name.startswith("mcp__"),
            }
        )  # fmt: skip
    return out


@router.put("/tools/{name}/permission", status_code=204, tags=["outils"])
async def set_permission(name: str, body: PermissionIn, user: CurrentUser, db: Db) -> None:
    tool = (await all_tools(db, user.id)).get(name)
    if tool is None:
        raise NotFound("Outil inconnu.")
    if tool.risk == "high" and body.policy == "allow":
        raise AiraError("Une action à risque élevé demande toujours une validation.", code="validation_obligatoire")
    await db.execute(
        insert(ToolPermission)
        .values(id=uuid.uuid4(), user_id=user.id, tool=name, policy=body.policy)
        .on_conflict_do_update(index_elements=["user_id", "tool"], set_={"policy": body.policy})
    )
    db.add(AuditLog(user_id=user.id, action="permission_outil", target=name, data={"politique": body.policy}))
    await db.commit()


def public_server(s: McpServer) -> dict[str, Any]:
    return {
        **ser.pick(s, "id", "slug", "name", "url", "enabled", "last_error", "created_at"),
        "has_headers": s.encrypted_headers is not None,
        "tools": [t["name"] for t in s.tools],
    }


@router.get("/mcp-servers", tags=["outils"])
async def mcp_servers(user: CurrentUser, db: Db) -> list[dict[str, Any]]:
    rows = (await db.execute(select(McpServer).where(McpServer.user_id == user.id).order_by(McpServer.name))).scalars()
    return [public_server(s) for s in rows]


@router.post("/mcp-servers", status_code=201, tags=["outils"])
async def add_mcp_server(body: McpServerIn, user: CurrentUser, db: Db) -> dict[str, Any]:
    """Le serveur doit répondre : on n'enregistre pas une intégration qui ne fonctionne pas."""
    slug = re.sub(r"[^a-z0-9]+", "_", body.name.lower()).strip("_")[:24] or "mcp"
    exists = await db.execute(select(McpServer.id).where(McpServer.user_id == user.id, McpServer.slug == slug))
    if exists.scalar_one_or_none():
        raise Conflict("Un serveur porte déjà ce nom.")
    found = await discover(body.url, body.headers)
    s = McpServer(
        id=uuid.uuid4(), user_id=user.id, slug=slug, name=body.name, url=body.url, tools=found, enabled=True,
        last_error="", encrypted_headers=encrypt_secret(json.dumps(body.headers)) if body.headers else None,
    )  # fmt: skip
    db.add(s)
    db.add(AuditLog(user_id=user.id, action="mcp_ajoute", target=slug, data={"outils": len(found)}))
    await db.commit()
    await db.refresh(s)
    return public_server(s)


@router.post("/mcp-servers/{server_id}/refresh", tags=["outils"])
async def refresh_mcp(server_id: uuid.UUID, user: CurrentUser, db: Db) -> dict[str, Any]:
    from app.tools.mcp import server_headers

    s = await owned(db, McpServer, user.id, server_id, "Serveur MCP")
    try:
        s.tools, s.last_error = await discover(s.url, server_headers(s)), ""
    except AiraError as exc:
        s.last_error = exc.message
    await db.commit()
    return public_server(s)


@router.patch("/mcp-servers/{server_id}", tags=["outils"])
async def patch_mcp(server_id: uuid.UUID, body: McpServerPatch, user: CurrentUser, db: Db) -> dict[str, Any]:
    s = await owned(db, McpServer, user.id, server_id, "Serveur MCP")
    s.enabled = body.enabled
    await db.commit()
    return public_server(s)


@router.delete("/mcp-servers/{server_id}", status_code=204, tags=["outils"])
async def delete_mcp(server_id: uuid.UUID, user: CurrentUser, db: Db) -> None:
    await db.delete(await owned(db, McpServer, user.id, server_id, "Serveur MCP"))
    await db.commit()
