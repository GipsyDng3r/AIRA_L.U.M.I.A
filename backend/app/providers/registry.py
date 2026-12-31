"""Instancie les fournisseurs configurés. Une clé saisie dans l'interface prime sur l'environnement."""

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import decrypt_secret
from app.models import ModelEntry, ProviderCredential
from app.providers import names, pc_link
from app.providers.anthropic import AnthropicProvider
from app.providers.base import Provider
from app.providers.gemini import GeminiProvider
from app.providers.ollama import OllamaProvider
from app.providers.openai_compatible import MistralProvider, OneMinProvider, OpenAIProvider, OpenRouterProvider

CLOUD: dict[str, type[Provider]] = {
    "openrouter": OpenRouterProvider,
    "onemin": OneMinProvider,
    "mistral": MistralProvider,
    "anthropic": AnthropicProvider,
    "openai": OpenAIProvider,
    "gemini": GeminiProvider,
}
ALL_PROVIDERS = [*CLOUD, "ollama"]
_client: httpx.AsyncClient | None = None


def http_client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(
            timeout=httpx.Timeout(get_settings().provider_timeout_seconds, connect=6),
            # Une connexion gardée ouverte évite une nouvelle négociation TLS à chaque message.
            limits=httpx.Limits(max_connections=50, keepalive_expiry=120),
        )
        # httpx n'expose pas ce réglage. Le remplacer ici, plutôt que fournir un transport, garde les proxys du système.
        _client._transport._pool._network_backend = names.backend()  # type: ignore[attr-defined]
    return _client


async def close_http_client() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


async def stored_credentials(db: AsyncSession) -> dict[str, str]:
    rows = (await db.execute(select(ProviderCredential))).scalars()
    return {r.provider: r.encrypted_value for r in rows}


async def pc_known(db: AsyncSession) -> bool:
    """Un PC a-t-il un modèle pour Aira, qu'il soit allumé ou non ?"""
    if get_settings().ollama_base_url or await pc_link.present():
        return True
    return bool(await db.scalar(select(ModelEntry.id).where(ModelEntry.is_local).limit(1)))


async def get_providers(db: AsyncSession) -> dict[str, Provider]:
    s = get_settings()
    stored = await stored_credentials(db)
    out: dict[str, Provider] = {}
    for name, cls in CLOUD.items():
        env = getattr(s, f"{name}_api_key")
        key = decrypt_secret(stored[name]) if name in stored else (env.get_secret_value() if env else None)
        if key:
            out[name] = cls(getattr(s, f"{name}_base_url"), key, http_client())
    if s.ollama_base_url:
        out["ollama"] = OllamaProvider(s.ollama_base_url, None, http_client())
    elif await pc_known(db):
        out["ollama"] = OllamaProvider(pc_link.URL, None, pc_link.client(s.provider_timeout_seconds))
    return out
