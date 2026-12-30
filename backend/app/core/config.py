"""Configuration centralisée, lue uniquement depuis l'environnement (ou un fichier .env)."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore", env_ignore_empty=True)

    environment: Literal["development", "test", "production"] = "development"
    app_version: str = "2.0.0-beta.1"
    log_level: str = "INFO"

    # Secrets serveur
    secret_key: SecretStr
    # Clé dédiée au chiffrement des secrets stockés en base. À défaut, dérivée de SECRET_KEY.
    encryption_key: SecretStr | None = None
    database_url: SecretStr
    redis_url: SecretStr = SecretStr("redis://localhost:6379/0")

    # HTTP
    cors_origins: str = "http://localhost:5173,http://localhost:4173"
    max_body_bytes: int = 30 * 1024 * 1024
    rate_limit_per_minute: int = 120
    auth_rate_limit_per_minute: int = 10

    # Comptes
    allow_registration: bool = False  # le tout premier compte est toujours autorisé (administrateur)
    access_token_minutes: int = 15
    refresh_token_days: int = 30

    # Fournisseurs IA (tous optionnels)
    openrouter_api_key: SecretStr | None = None
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    anthropic_api_key: SecretStr | None = None
    anthropic_base_url: str = "https://api.anthropic.com"
    onemin_api_key: SecretStr | None = None
    onemin_base_url: str = "https://api.1min.ai/openai/v1"
    mistral_api_key: SecretStr | None = None
    mistral_base_url: str = "https://api.mistral.ai/v1"
    # Données du PC : traitement dans l'Union européenne ou l'AELE. https://docs.mistral.ai/inference/regional-inference
    mistral_eu_base_url: str = "https://api.eu.mistral.ai/v1"
    # Liste fermée : Mistral s'entraîne sur les échanges de ses modèles en avant-première, même après une opposition
    # (conditions commerciales, 4.3). Vérifié le 29 décembre 2026 : ces deux-là n'en font pas partie et lisent les images.
    mistral_eu_models: str = "mistral-small-2603,mistral-large-4-0,mistral-large-4"
    openai_api_key: SecretStr | None = None
    openai_base_url: str = "https://api.openai.com/v1"
    gemini_api_key: SecretStr | None = None
    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta"
    ollama_base_url: str | None = None
    # Avec Ollama, le PC répond en premier aux demandes courantes. Chacun peut le désactiver dans « Modèles IA ».
    local_first: bool = True
    provider_timeout_seconds: float = 180
    registry_refresh_minutes: int = 360
    # Lit le catalogue public d'OpenRouter pour connaître les tarifs des API directes (aucune donnée envoyée).
    public_price_catalog: bool = True
    model_profiles_path: Path = Path(__file__).resolve().parents[2] / "config" / "model_profiles.json"

    # Embeddings. Sans modèle configuré, la recherche est lexicale (plein texte PostgreSQL).
    embedding_provider: Literal["none", "ollama", "openai", "openrouter"] = "none"
    embedding_model: str = ""
    local_embedding_model: str = ""  # modèle Ollama utilisé pour les données « 100 % local »

    # Outils
    # « openrouter » : avec la clé déjà enregistrée, sans autre compte.
    search_provider: Literal["openrouter", "none", "tavily", "brave", "searxng"] = "openrouter"
    search_api_key: SecretStr | None = None
    searxng_url: str | None = None
    github_token: SecretStr | None = None
    sandbox_url: str | None = None
    sandbox_token: SecretStr | None = None
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from: str | None = None
    # Hôtes privés explicitement autorisés pour les serveurs MCP (ex. « mcp-notes:8000 »).
    mcp_allowed_private_hosts: str = ""

    # Maison. L'application Home Assistant les fournit d'elle-même ; ailleurs, un jeton d'accès longue durée.
    home_assistant_url: str | None = None
    home_assistant_token: SecretStr | None = None

    data_dir: Path = Path("./data")
    max_upload_bytes: int = 25 * 1024 * 1024

    # Observabilité (métadonnées uniquement, jamais de contenu)
    langfuse_public_key: SecretStr | None = None
    langfuse_secret_key: SecretStr | None = None
    langfuse_base_url: str | None = None

    # Worker
    worker_concurrency: int = Field(default=2, ge=1, le=16)

    @field_validator("database_url", mode="after")
    @classmethod
    def _asyncpg_url(cls, v: SecretStr) -> SecretStr:
        url = v.get_secret_value()
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                url = "postgresql+asyncpg://" + url[len(prefix) :]
        return SecretStr(url)

    @model_validator(mode="after")
    def _strong_secret(self) -> "Settings":
        key = self.secret_key.get_secret_value()
        if len(key) < 32 or key.lower().startswith(("change", "remplacer")):
            raise ValueError(
                "SECRET_KEY doit être une valeur aléatoire d'au moins 32 caractères "
                "(python -c 'import secrets; print(secrets.token_urlsafe(48))')"
            )
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @property
    def psycopg_url(self) -> str:
        return self.database_url.get_secret_value().replace("postgresql+asyncpg://", "postgresql://")


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
