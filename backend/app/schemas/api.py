"""Schémas d'entrée. extra="forbid" : tout champ inconnu est refusé."""

import uuid
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints

Privacy = Literal["memory", "local"]
AnyPrivacy = Literal["memory", "incognito", "local"]
Mode = Literal["chat", "auto", "agent", "mission"]
StrategyName = Literal["economy", "balanced", "quality"]
Category = Literal[
    "personnelle", "technique", "projets", "conversationnelle", "agentique", "preferences", "logiciels", "competences"
]
Sensitivity = Literal["normal", "sensitive"]
Usd = Annotated[Decimal, Field(ge=0, le=100000)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Prompt = Annotated[str, StringConstraints(min_length=1, max_length=200_000)]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RegisterIn(In):
    email: EmailStr
    password: Annotated[str, StringConstraints(min_length=10, max_length=200)]
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] = ""
    device: str = Field("", max_length=200)


class LoginIn(In):
    email: EmailStr
    password: str = Field(max_length=200)
    device: str = Field("", max_length=200)


class LinkIn(In):
    code: str = Field(max_length=200)
    device: str = Field("", max_length=200)


class RefreshIn(In):
    refresh_token: str = Field(max_length=200)


class PasswordIn(In):
    current_password: str = Field(max_length=200)
    new_password: Annotated[str, StringConstraints(min_length=10, max_length=200)]


class ConfirmIn(In):
    password: str = Field(max_length=200)


class UserPatch(In):
    is_active: bool | None = None
    role: Literal["user", "admin"] | None = None


class SettingsPatch(In):
    display_name: str | None = Field(None, max_length=120)
    default_privacy: AnyPrivacy | None = None
    default_mode: Mode | None = None
    default_strategy: StrategyName | None = None
    use_memory: bool | None = None
    auto_memory: Literal["off", "suggest", "auto"] | None = None
    share_sensitive_memories: bool | None = None
    retention_days: int | None = Field(None, ge=0, le=3650)  # 0 : conservation illimitée
    notifications: bool | None = None
    prefer_local: bool | None = None  # le modèle du PC répond d'abord, quand il est allumé
    prefer_onemin: bool | None = None  # utiliser les crédits 1minAI avant OpenRouter
    simple_provider: Literal["auto", "mistral", "openai", "none"] | None = None  # répond aux questions simples
    # Fournisseur européen que l'utilisateur a réglé (crédit, entraînement désactivé) pour les données de son PC.
    pc_provider: Literal["none", "mistral"] | None = None
    city: str | None = Field(None, max_length=120)  # pour la météo quand aucun lieu n'est précisé
    image_model: str | None = Field(None, max_length=200)  # « auto » suit la stratégie de la conversation


class ProjectIn(In):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    description: str = Field("", max_length=5000)


class ConversationIn(In):
    title: Short | None = None
    privacy_mode: Privacy = "memory"
    operating_mode: Mode = "auto"
    strategy: StrategyName = "balanced"
    forced_model: str | None = Field(None, max_length=300)
    budget_usd: Usd | None = None
    context: str = Field("", max_length=20000)
    project_id: uuid.UUID | None = None


class ConversationPatch(In):
    title: Short | None = None
    privacy_mode: Privacy | None = None
    operating_mode: Mode | None = None
    strategy: StrategyName | None = None
    forced_model: str | None = Field(None, max_length=300)
    budget_usd: Usd | None = None
    context: str | None = Field(None, max_length=20000)
    project_id: uuid.UUID | None = None
    pinned: bool | None = None
    archived: bool | None = None


class DeviceIn(In):
    """Compagnon Windows prêt à ouvrir des fichiers. Seul le nom des dossiers autorisés est donné, pas leur emplacement."""

    folders: list[Annotated[str, Field(min_length=1, max_length=120)]] = Field(default_factory=list, max_length=50)
    # Ce que ce compagnon sait faire en plus. « control » : prendre la main dans une application. « character » : créer un
    # personnage 3D avec ComfyUI.
    features: list[Literal["control", "music", "character"]] = Field(default_factory=list, max_length=10)


class PcAnswerIn(In):
    """Morceau de la réponse du modèle du PC. `status` accompagne le premier."""

    status: int | None = Field(None, ge=200, le=599)
    text: str = Field("", max_length=8_000_000)
    end: bool = False
    error: bool = False


class DeviceAnswerIn(In):
    """Réponse du compagnon à une demande : un texte, un fichier à lire, ou un refus."""

    text: str = Field("", max_length=100_000)
    error: str = Field("", max_length=1000)
    name: str = Field("", max_length=255)
    data_b64: str | None = Field(None, max_length=14_000_000)


OnlineService = Literal["", "onemin", "openrouter", "mistral", "openai", "anthropic", "gemini"]


class MessageIn(In):
    content: Prompt
    document_ids: list[uuid.UUID] = Field(default_factory=list, max_length=20)
    # Reprend la dernière question (nouvel essai) au lieu d'en ajouter une.
    retry: bool = False
    confirm_over_budget: bool = False
    online: OnlineService = ""  # service en ligne accepté pour cette réponse, quand le modèle du PC ne peut pas répondre
    from_pc: bool = False  # posée depuis le compagnon Windows
    device: DeviceIn | None = None
    follow_topic: bool = False  # l'application sait suivre la réponse dans une nouvelle conversation si le sujet change


class ImageIn(In):
    mime: Literal["image/png", "image/jpeg", "image/gif", "image/webp"]
    data_b64: str = Field(max_length=14_000_000)


class TurnIn(In):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=200_000)


class IncognitoIn(In):
    """Le contexte vit dans l'appareil : le serveur le reçoit à chaque tour et n'en garde rien."""

    content: Prompt
    history: list[TurnIn] = Field(default_factory=list, max_length=200)
    texts: list[dict[Literal["name", "text"], str]] = Field(default_factory=list, max_length=10)
    images: list[ImageIn] = Field(default_factory=list, max_length=5)
    strategy: StrategyName = "balanced"
    operating_mode: Literal["chat", "auto"] = "auto"
    forced_model: str | None = Field(None, max_length=300)
    confirm_over_budget: bool = False
    online: OnlineService = ""


class VoiceIn(In):
    text: str = Field(min_length=1, max_length=2000)
    conversation_id: uuid.UUID | None = None


class RouteIn(In):
    prompt: Prompt
    strategy: StrategyName = "balanced"
    privacy: AnyPrivacy = "memory"
    forced_model: str | None = None


class ModelPatch(In):
    enabled: bool


class CredentialIn(In):
    value: str = Field(min_length=8, max_length=500)


class GoogleProjectIn(In):
    client_id: str = Field(pattern=r"^\s*[\w.-]{8,200}\.apps\.googleusercontent\.com\s*$")
    client_secret: str = Field(min_length=8, max_length=300)


class MemoryIn(In):
    category: Category
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    sensitivity: Sensitivity = "normal"
    local_only: bool = False
    project_id: uuid.UUID | None = None


class MemoryPatch(In):
    category: Category | None = None
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)] | None = None
    sensitivity: Sensitivity | None = None
    status: Literal["active", "archived"] | None = None
    local_only: bool | None = None
    project_id: uuid.UUID | None = None


class SoftwareNoteIn(In):
    app: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=3000)]
    # Faux pour reprendre les anciennes notes d'un PC sans écraser celles du serveur.
    replace: bool = True


class MemoryImportIn(In):
    memories: list[dict[str, Any]] = Field(max_length=2000)


class BudgetIn(In):
    monthly_usd: Usd | None = None
    daily_usd: Usd | None = None
    conversation_usd: Usd | None = None
    mission_usd: Usd | None = None
    on_limit: Literal["block", "confirm", "downgrade", "local_only"] = "block"


class LimitsIn(In):
    max_steps: int = Field(60, ge=3, le=300)
    max_model_calls: int = Field(40, ge=2, le=200)
    timeout_seconds: int = Field(1800, ge=60, le=14400)
    max_corrections: int = Field(2, ge=0, le=4)


class MissionIn(In):
    objective: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=20000)]
    title: Short | None = None
    mode: Literal["agent", "mission"] = "mission"
    privacy_mode: Privacy = "memory"
    strategy: StrategyName = "balanced"
    forced_model: str | None = Field(None, max_length=300)
    project_id: uuid.UUID | None = None
    budget_usd: Usd | None = None
    require_plan_approval: bool = True
    limits: LimitsIn = Field(default_factory=LimitsIn)


class MissionPatch(In):
    budget_usd: Usd | None = None
    limits: LimitsIn | None = None


class DecisionIn(In):
    approve: bool
    note: str = Field("", max_length=1000)


class PermissionIn(In):
    policy: Literal["allow", "ask", "deny"]


class McpServerIn(In):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    url: str = Field(max_length=500, pattern=r"^https?://")
    headers: dict[str, str] = Field(default_factory=dict)


class McpServerPatch(In):
    enabled: bool


class ConversationImportIn(In):
    format: Literal["aira-conversation-v1", "oria-conversation-v1"]  # second : exports d'avant la 0.11.0
    title: Short
    privacy_mode: Privacy = "memory"
    messages: list[TurnIn] = Field(max_length=5000)
