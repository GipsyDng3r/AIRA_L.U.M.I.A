"""Contrat commun à tous les fournisseurs. Le reste de l'application ne connaît que ces types."""

import asyncio
import json
import socket
import time
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

import httpx

from app.core.background import spawn
from app.core.logging import log


@dataclass(slots=True)
class Image:
    mime: str
    data_b64: str


@dataclass(slots=True)
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]
    # Données opaques à renvoyer telles quelles (ex. signature de raisonnement Gemini).
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class ChatMessage:
    role: Literal["system", "user", "assistant", "tool"]
    content: str = ""
    images: list[Image] = field(default_factory=list)
    tool_calls: list[ToolCall] = field(default_factory=list)
    tool_call_id: str | None = None
    tool_name: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class ToolDefinition:
    name: str
    description: str
    parameters: dict[str, Any]


@dataclass(slots=True)
class ChatRequest:
    model: str
    messages: list[ChatMessage]
    tools: list[ToolDefinition] = field(default_factory=list)
    max_tokens: int = 4096
    json_mode: bool = False
    # Demande au fournisseur, s'il le permet, de ne pas conserver ni réutiliser les données.
    no_retention: bool = False
    # Réflexion allégée (« low » ou « none »), pour les modèles qui l'acceptent.
    effort: str | None = None


@dataclass(slots=True)
class TextDelta:
    text: str


@dataclass(slots=True)
class Thinking:
    """Le modèle travaille sans encore écrire : réflexion, ou outil en préparation. Le contenu n'est pas transmis."""


@dataclass(slots=True)
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    cost: Decimal | None = None  # uniquement si le fournisseur l'a communiqué


@dataclass(slots=True)
class Completed:
    finish_reason: Literal["stop", "length", "tool_calls", "refusal", "error"]
    tool_calls: list[ToolCall] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)


StreamEvent = TextDelta | Thinking | Usage | Completed


@dataclass(slots=True)
class ModelInfo:
    """Photographie d'un modèle, telle que la voit le routeur."""

    provider: str
    model_id: str
    name: str
    capabilities: set[str] = field(default_factory=set)  # tools reasoning json vision
    modalities: set[str] = field(default_factory=lambda: {"text"})
    input_price: Decimal | None = None
    output_price: Decimal | None = None
    price_source: str | None = None
    context_window: int | None = None
    max_output: int | None = None
    reasoning_level: int = 0
    quality: float = 0.5
    coding_quality: float | None = None
    quality_source: str = "heuristique"
    latency_ms: int | None = None
    available: bool = True
    enabled: bool = True
    is_local: bool = False
    released_at: datetime | None = None

    @property
    def id(self) -> str:
        return f"{self.provider}:{self.model_id}"

    @property
    def priced(self) -> bool:
        return self.is_local or (self.input_price is not None and self.output_price is not None)

    def cost(self, input_tokens: int, output_tokens: int) -> Decimal | None:
        if self.is_local:
            return Decimal(0)
        if self.input_price is None or self.output_price is None:
            return None
        return self.input_price * input_tokens + self.output_price * output_tokens


ErrorKind = Literal["auth", "rate_limit", "context", "refusal", "unavailable", "bad_request", "credits", "slow", "forbidden"]


class ProviderError(Exception):
    """Le message ne reprend jamais la réponse brute, qui peut citer le contenu envoyé."""

    def __init__(self, provider: str, kind: ErrorKind, status: int | None = None):
        super().__init__(f"{provider}: {kind}" + (f" ({status})" if status else ""))
        self.provider, self.kind, self.status = provider, kind, status

    @property
    def cause(self) -> str:
        """Pour le journal : code HTTP ou type de l'erreur réseau, sans rien du contenu échangé."""
        inner = self.__cause__
        return " ".join(filter(None, [self.kind, str(self.status or ""), type(inner).__name__ if inner else ""]))

    @property
    def user_message(self) -> str:
        return {
            "auth": "La clé API de ce fournisseur est absente ou refusée.",
            "rate_limit": "Le fournisseur limite temporairement le débit.",
            "context": "La demande dépasse la fenêtre de contexte du modèle.",
            "refusal": "Le modèle a refusé de répondre.",
            "unavailable": "Le fournisseur est injoignable ou indisponible.",
            "bad_request": "Le fournisseur a rejeté la requête.",
            "forbidden": "Ce modèle est refusé pour ce compte (offre, réglage ou clé d'un éditeur).",
            "slow": "Le modèle tardait trop à répondre.",
            "credits": "Ce compte n'a plus de crédit, ou aucune offre n'y est activée.",
        }[self.kind]


def raise_for_status(provider: str, status: int, body: str = "") -> None:
    if status < 400:
        return
    lowered = body.lower()
    if status == 402 or "credit balance" in lowered or "insufficient_quota" in lowered:
        kind: ErrorKind = "credits"
    elif status == 403 and provider == "openrouter":
        # OpenRouter répond 403 pour un budget épuisé, mais aussi quand un seul éditeur refuse : par exemple si une clé
        # personnelle de cet éditeur est enregistrée chez OpenRouter avec une offre qui ne suffit pas.
        kind = "credits" if "limit_source" in lowered or "limit exceeded" in lowered else "forbidden"
    elif status in (401, 403):
        kind = "auth"
    elif status == 429:
        kind = "rate_limit"
    elif status == 413 or (status == 400 and ("context" in lowered or "too long" in lowered)):
        kind = "context"
    elif status >= 500 or status == 408:
        kind = "unavailable"
    else:
        kind = "bad_request"
    raise ProviderError(provider, kind, status)


def parse_arguments(raw: str) -> dict[str, Any]:
    try:
        value = json.loads(raw or "{}")
    except json.JSONDecodeError:
        return {"__arguments_invalides__": True}
    return value if isinstance(value, dict) else {"__arguments_invalides__": True}


HOSTS = {
    "onemin": "api.1min.ai", "openrouter": "openrouter.ai", "mistral": "api.mistral.ai", "openai": "api.openai.com",
    "anthropic": "api.anthropic.com", "gemini": "generativelanguage.googleapis.com",
}  # fmt: skip


class ConnectionTimer:
    """Signale dans le journal une connexion lente, en séparant la résolution du nom, le réseau et le chiffrement."""

    SLOW = 1.0

    def __init__(self, provider: str):
        self.provider, self.started = provider, 0.0

    async def __call__(self, event: str, info: dict[str, Any]) -> None:
        _, _, step = event.partition(".")
        name, _, state = step.partition(".")
        if name not in ("connect_tcp", "start_tls"):
            return
        if state == "started":
            self.started = time.monotonic()
            return
        elapsed = time.monotonic() - self.started
        if elapsed < self.SLOW and state != "failed":
            return
        log.warning("connexion_lente", provider=self.provider, step=name, state=state, ms=int(elapsed * 1000))
        if name == "connect_tcp":
            spawn(self._names())

    async def _names(self) -> None:
        """Une panne de résolution en IPv6 seulement est une cause fréquente d'attente fixe de 5 ou 10 secondes."""
        host = HOSTS.get(self.provider)
        if host is None:
            return
        report: dict[str, str] = {}
        for label, family in (("ipv4", socket.AF_INET), ("ipv6", socket.AF_INET6)):
            started = time.monotonic()
            try:
                await asyncio.get_running_loop().getaddrinfo(host, 443, family=family, type=socket.SOCK_STREAM)
                state = "ok"
            except OSError as exc:
                state = type(exc).__name__
            report[label] = f"{state} {int((time.monotonic() - started) * 1000)} ms"
        log.info("resolution_de_nom", provider=self.provider, **report)


class Provider(ABC):
    name: str
    is_local = False

    def __init__(self, base_url: str, api_key: str | None, client: httpx.AsyncClient):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.client = client

    def in_europe(self) -> "Provider":
        """Même compte, mais avec un traitement garanti en Europe. Échoue si le fournisseur ne le propose pas."""
        raise ProviderError(self.name, "forbidden")

    @abstractmethod
    async def list_models(self) -> list[ModelInfo]: ...

    @abstractmethod
    def stream_chat(self, request: ChatRequest) -> AsyncIterator[StreamEvent]: ...

    async def embed(self, model: str, texts: list[str]) -> list[list[float]]:
        raise ProviderError(self.name, "bad_request")

    def headers(self) -> dict[str, str]:
        return {}

    async def _get(self, path: str, **params: Any) -> dict[str, Any]:
        try:
            r = await self.client.get(self.base_url + path, params=params, headers=self.headers(), timeout=30,
                                      extensions={"trace": ConnectionTimer(self.name)})  # fmt: skip
        except httpx.HTTPError as exc:
            raise ProviderError(self.name, "unavailable") from exc
        raise_for_status(self.name, r.status_code, r.text)
        return r.json()

    async def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            r = await self.client.post(self.base_url + path, json=payload, headers=self.headers())
        except httpx.HTTPError as exc:
            raise ProviderError(self.name, "unavailable") from exc
        raise_for_status(self.name, r.status_code, r.text)
        return r.json()

    async def _lines(self, path: str, payload: dict[str, Any]) -> AsyncIterator[str]:
        try:
            async with self.client.stream(
                "POST", self.base_url + path, json=payload, headers=self.headers(),
                extensions={"trace": ConnectionTimer(self.name)},
            ) as r:
                if r.status_code >= 400:
                    body = (await r.aread()).decode(errors="replace")[:4000]
                    raise_for_status(self.name, r.status_code, body)
                async for line in r.aiter_lines():
                    yield line
        except httpx.HTTPError as exc:
            raise ProviderError(self.name, "unavailable") from exc

    async def _sse(self, path: str, payload: dict[str, Any]) -> AsyncIterator[dict[str, Any]]:
        async for line in self._lines(path, payload):
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if data == "[DONE]":
                return
            try:
                yield json.loads(data)
            except json.JSONDecodeError:
                continue
