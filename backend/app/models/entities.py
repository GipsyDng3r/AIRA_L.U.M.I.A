"""Modèle relationnel. Toute donnée personnelle porte un user_id et est effacée avec le compte."""

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

Money = Numeric(18, 9)


class Base(DeclarativeBase):
    type_annotation_map = {
        dict[str, Any]: JSONB,
        list[Any]: JSONB,
        uuid.UUID: UUID(as_uuid=True),
        datetime: DateTime(timezone=True),
        Decimal: Money,
    }


class IdMixin:
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)


class TimeMixin:
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


def user_fk(nullable: bool = False) -> Mapped[Any]:
    return mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=nullable)


class User(Base, IdMixin, TimeMixin):
    __tablename__ = "users"
    email: Mapped[str] = mapped_column(String(320), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    display_name: Mapped[str] = mapped_column(String(120), default="")
    role: Mapped[str] = mapped_column(String(20), default="user")
    is_active: Mapped[bool] = mapped_column(default=True)
    settings: Mapped[dict[str, Any]] = mapped_column(default=dict)


class AuthSession(Base, IdMixin):
    """Une session par appareil. Le jeton de renouvellement tourne à chaque usage."""

    __tablename__ = "auth_sessions"
    user_id: Mapped[uuid.UUID] = user_fk()
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    previous_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    device: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_used_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    revoked_at: Mapped[datetime | None]


class Project(Base, IdMixin, TimeMixin):
    __tablename__ = "projects"
    user_id: Mapped[uuid.UUID] = user_fk()
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")


class Conversation(Base, IdMixin, TimeMixin):
    """Jamais créée pour une conversation incognito."""

    __tablename__ = "conversations"
    user_id: Mapped[uuid.UUID] = user_fk()
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="SET NULL"))
    title: Mapped[str] = mapped_column(String(200), default="Nouvelle conversation")
    privacy_mode: Mapped[str] = mapped_column(String(16), default="memory")
    operating_mode: Mapped[str] = mapped_column(String(16), default="auto")
    strategy: Mapped[str] = mapped_column(String(16), default="balanced")
    forced_model: Mapped[str | None] = mapped_column(String(300))
    budget_usd: Mapped[Decimal | None]
    context: Mapped[str] = mapped_column(Text, default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    summary_until: Mapped[datetime | None]
    pinned: Mapped[bool] = mapped_column(default=False)
    archived: Mapped[bool] = mapped_column(default=False)
    __table_args__ = (Index("ix_conversations_user_updated", "user_id", "updated_at"),)


class Message(Base, IdMixin):
    __tablename__ = "messages"
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(16))
    content: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="complete")
    attachments: Mapped[list[Any]] = mapped_column(default=list)
    meta: Mapped[dict[str, Any]] = mapped_column(default=dict)
    # clock_timestamp : deux messages d'une même transaction gardent leur ordre.
    created_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class Memory(Base, IdMixin, TimeMixin):
    __tablename__ = "memories"
    user_id: Mapped[uuid.UUID] = user_fk()
    category: Mapped[str] = mapped_column(String(20))
    content: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(200), default="utilisateur")
    sensitivity: Mapped[str] = mapped_column(String(10), default="normal")
    status: Mapped[str] = mapped_column(String(10), default="active")
    # Un souvenir né dans une conversation locale ne quitte jamais la machine.
    local_only: Mapped[bool] = mapped_column(default=False)
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="SET NULL"))
    embedding: Mapped[Any | None] = mapped_column(Vector())
    embedding_model: Mapped[str | None] = mapped_column(String(200))
    __table_args__ = (Index("ix_memories_fts", text("to_tsvector('french', content)"), postgresql_using="gin"),)


class Document(Base, IdMixin, TimeMixin):
    __tablename__ = "documents"
    user_id: Mapped[uuid.UUID] = user_fk()
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="SET NULL"))
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(255))
    kind: Mapped[str] = mapped_column(String(20))
    mime: Mapped[str] = mapped_column(String(120))
    size: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(16), default="ready")
    error: Mapped[str] = mapped_column(Text, default="")
    char_count: Mapped[int] = mapped_column(Integer, default=0)
    local_only: Mapped[bool] = mapped_column(default=False)
    # Fichier créé par Aira : son contenu binaire est conservé et peut être téléchargé.
    stored: Mapped[bool] = mapped_column(default=False, server_default=text("false"))


class DocumentChunk(Base, IdMixin):
    __tablename__ = "document_chunks"
    document_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = user_fk()
    position: Mapped[int]
    location: Mapped[str] = mapped_column(String(120), default="")
    content: Mapped[str] = mapped_column(Text)
    embedding: Mapped[Any | None] = mapped_column(Vector())
    embedding_model: Mapped[str | None] = mapped_column(String(200))
    __table_args__ = (Index("ix_chunks_fts", text("to_tsvector('french', content)"), postgresql_using="gin"),)


class ModelEntry(Base):
    """Registre dynamique des modèles, alimenté par les API des fournisseurs."""

    __tablename__ = "models"
    id: Mapped[str] = mapped_column(String(300), primary_key=True)  # fournisseur:identifiant
    provider: Mapped[str] = mapped_column(String(30), index=True)
    model_id: Mapped[str] = mapped_column(String(260))
    name: Mapped[str] = mapped_column(String(260))
    capabilities: Mapped[list[Any]] = mapped_column(default=list)
    modalities: Mapped[list[Any]] = mapped_column(default=list)
    input_price: Mapped[Decimal | None]  # USD par token
    output_price: Mapped[Decimal | None]
    price_source: Mapped[str | None] = mapped_column(String(60))
    price_updated_at: Mapped[datetime | None]
    context_window: Mapped[int | None]
    max_output: Mapped[int | None]
    reasoning_level: Mapped[int] = mapped_column(default=0)
    quality: Mapped[float] = mapped_column(Float, default=0.5)
    coding_quality: Mapped[float | None] = mapped_column(Float)
    quality_source: Mapped[str] = mapped_column(String(40), default="heuristique")
    latency_ms: Mapped[int | None]
    available: Mapped[bool] = mapped_column(default=True)
    enabled: Mapped[bool] = mapped_column(default=True)
    is_local: Mapped[bool] = mapped_column(default=False)
    released_at: Mapped[datetime | None]
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class ProviderCredential(Base):
    __tablename__ = "provider_credentials"
    provider: Mapped[str] = mapped_column(String(30), primary_key=True)
    encrypted_value: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class GoogleAccount(Base):
    """Projet Google Cloud et accès en lecture d'un utilisateur. `encrypted_token` vide : compte à relier."""

    __tablename__ = "google_accounts"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    client_id: Mapped[str] = mapped_column(String(300))
    encrypted_secret: Mapped[str] = mapped_column(Text)
    encrypted_token: Mapped[str | None] = mapped_column(Text)
    email: Mapped[str] = mapped_column(String(320), default="")
    scopes: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class UsageRecord(Base, IdMixin):
    """Une ligne par appel de modèle. reserved_cost évite les dépassements entre appels simultanés."""

    __tablename__ = "usage_records"
    user_id: Mapped[uuid.UUID] = user_fk()
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("conversations.id", ondelete="SET NULL"), index=True
    )
    mission_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("missions.id", ondelete="SET NULL"), index=True)
    agent: Mapped[str] = mapped_column(String(40), default="assistant")
    kind: Mapped[str] = mapped_column(String(20), default="chat")
    provider: Mapped[str] = mapped_column(String(30))
    model: Mapped[str] = mapped_column(String(300))
    input_tokens: Mapped[int] = mapped_column(default=0)
    output_tokens: Mapped[int] = mapped_column(default=0)
    # reserved | estimated | confirmed | local | unknown
    status: Mapped[str] = mapped_column(String(12), default="reserved")
    estimated_cost: Mapped[Decimal] = mapped_column(default=Decimal(0))
    confirmed_cost: Mapped[Decimal | None]
    input_price: Mapped[Decimal | None]
    output_price: Mapped[Decimal | None]
    success: Mapped[bool] = mapped_column(default=True)
    latency_ms: Mapped[int | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    __table_args__ = (Index("ix_usage_user_created", "user_id", "created_at"),)


class BudgetPolicy(Base):
    __tablename__ = "budget_policies"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    monthly_usd: Mapped[Decimal | None]
    daily_usd: Mapped[Decimal | None]
    conversation_usd: Mapped[Decimal | None]
    mission_usd: Mapped[Decimal | None]
    # block | confirm | downgrade | local_only
    on_limit: Mapped[str] = mapped_column(String(12), default="block")
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class BudgetAlert(Base, IdMixin):
    __tablename__ = "budget_alerts"
    user_id: Mapped[uuid.UUID] = user_fk()
    scope: Mapped[str] = mapped_column(String(20))
    period: Mapped[str] = mapped_column(String(60))
    threshold: Mapped[int]
    spent: Mapped[Decimal]
    limit_usd: Mapped[Decimal]
    acknowledged: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    __table_args__ = (UniqueConstraint("user_id", "scope", "period", "threshold"),)


class Mission(Base, IdMixin, TimeMixin):
    __tablename__ = "missions"
    user_id: Mapped[uuid.UUID] = user_fk()
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("conversations.id", ondelete="SET NULL"), index=True
    )
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="SET NULL"))
    title: Mapped[str] = mapped_column(String(200))
    objective: Mapped[str] = mapped_column(Text)
    mode: Mapped[str] = mapped_column(String(10), default="mission")  # agent | mission
    privacy_mode: Mapped[str] = mapped_column(String(16), default="memory")
    strategy: Mapped[str] = mapped_column(String(16), default="balanced")
    forced_model: Mapped[str | None] = mapped_column(String(300))
    # queued running awaiting_plan awaiting_approval paused completed failed cancelled
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    # Demande de l'utilisateur, appliquée par le worker : none | pause | cancel
    control: Mapped[str] = mapped_column(String(10), default="none")
    require_plan_approval: Mapped[bool] = mapped_column(default=True)
    plan: Mapped[list[Any]] = mapped_column(default=list)
    limits: Mapped[dict[str, Any]] = mapped_column(default=dict)
    budget_usd: Mapped[Decimal | None]
    estimated_cost: Mapped[Decimal | None]
    steps: Mapped[int] = mapped_column(default=0)
    model_calls: Mapped[int] = mapped_column(default=0)
    active_seconds: Mapped[float] = mapped_column(Float, default=0)
    current_agent: Mapped[str | None] = mapped_column(String(40))
    report: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    lease_until: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]


class MissionEvent(Base):
    __tablename__ = "mission_events"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    mission_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("missions.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(30))
    agent: Mapped[str] = mapped_column(String(40), default="orchestrateur")
    summary: Mapped[str] = mapped_column(Text, default="")
    data: Mapped[dict[str, Any]] = mapped_column(default=dict)
    created_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class Approval(Base, IdMixin):
    """Validation humaine. args_hash lie l'accord aux paramètres exacts présentés à l'utilisateur."""

    __tablename__ = "approvals"
    user_id: Mapped[uuid.UUID] = user_fk()
    mission_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("missions.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10), default="tool")  # tool | plan | budget
    call_id: Mapped[str] = mapped_column(String(200), default="")
    tool: Mapped[str] = mapped_column(String(200), default="")
    risk: Mapped[str] = mapped_column(String(10), default="high")
    args: Mapped[dict[str, Any]] = mapped_column(default=dict)
    args_hash: Mapped[str] = mapped_column(String(64), default="")
    status: Mapped[str] = mapped_column(String(10), default="pending")  # pending approved denied consumed
    note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    decided_at: Mapped[datetime | None]


class ToolPermission(Base, IdMixin):
    __tablename__ = "tool_permissions"
    user_id: Mapped[uuid.UUID] = user_fk()
    tool: Mapped[str] = mapped_column(String(200))
    policy: Mapped[str] = mapped_column(String(6))  # allow | ask | deny
    __table_args__ = (UniqueConstraint("user_id", "tool"),)


class McpServer(Base, IdMixin, TimeMixin):
    __tablename__ = "mcp_servers"
    user_id: Mapped[uuid.UUID] = user_fk()
    slug: Mapped[str] = mapped_column(String(30))
    name: Mapped[str] = mapped_column(String(120))
    url: Mapped[str] = mapped_column(String(500))
    encrypted_headers: Mapped[str | None] = mapped_column(Text)
    enabled: Mapped[bool] = mapped_column(default=True)
    tools: Mapped[list[Any]] = mapped_column(default=list)
    last_error: Mapped[str] = mapped_column(Text, default="")
    __table_args__ = (UniqueConstraint("user_id", "slug"),)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[uuid.UUID] = user_fk()
    action: Mapped[str] = mapped_column(String(60))
    target: Mapped[str] = mapped_column(String(200), default="")
    outcome: Mapped[str] = mapped_column(String(20), default="ok")
    data: Mapped[dict[str, Any]] = mapped_column(default=dict)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
