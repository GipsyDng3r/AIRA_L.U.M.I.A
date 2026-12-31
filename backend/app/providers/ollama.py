"""Modèles locaux via Ollama. Aucune requête ne quitte l'hôte configuré."""

import asyncio
import json
import re
import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

from app.core.logging import log
from app.providers import pc_link
from app.providers.base import (
    ChatRequest,
    Completed,
    ModelInfo,
    Provider,
    ProviderError,
    StreamEvent,
    TextDelta,
    ToolCall,
    Usage,
)

# Contexte de chaque modèle en mémoire. En changer oblige Ollama à recharger le modèle et à tout relire : plus de vingt
# secondes, mesurées sur une RX 5700 XT.
_loaded: dict[str, tuple[int, float]] = {}
KEEP_ALIVE_SECONDS = 600
# Caractères par token, relevés sur les vraies réponses : une estimation trop haute agrandirait le contexte, et le modèle
# serait rechargé en débordant de la carte graphique.
_density: dict[str, float] = {}
DENSITY = 3.4  # avant la première mesure : 3,5 à 3,7 relevés avec Qwen3.5 en français
SHORT_REPLY, SHORT_ROOM = 1500, 700
# Un objet 3D tient en un millier de tokens. En réserver 4 096 doublait le contexte : le modèle débordait de la carte, et
# la question du 31 décembre 2026 a attendu 51 secondes. Une réponse coupée est refaite avec `FULL_ROOM`.
LONG_ROOM, FULL_ROOM = 1300, 4096
SMALLEST_CONTEXT = 8192  # tient entièrement sur une carte de 8 Go avec Qwen3.5 9B

# Le PC est-il allumé ? Une réponse vaut quelques secondes, pour ne pas le redemander à chaque étape.
_seen: dict[str, tuple[bool, float]] = {}
UP_SECONDS, DOWN_SECONDS, PULSE_TIMEOUT = 30.0, 15.0, 0.8
MALFORMED = re.compile(r"pars|syntax|xml|tool call", re.I)
LINK_TIMEOUT = 2.5  # par le compagnon, qui peut avoir à renouveler sa session


def lost(url: str, seconds: float = DOWN_SECONDS) -> None:
    """Le PC vient de ne pas répondre : les prochaines demandes ne l'attendent pas."""
    _seen[url.rstrip("/")] = (False, time.monotonic() + seconds)


def forget(url: str) -> None:
    """Le PC vient de se connecter : on lui redemande."""
    _seen.pop(url, None)


def _context(model: str, needed: int, running: int = 0) -> int:
    """Palier de contexte suffisant, sans revenir à un plus petit tant que le modèle reste chargé.

    `running` : contexte annoncé par Ollama, qu'un autre processus a pu choisir."""
    size = SMALLEST_CONTEXT
    while size < needed and size < 131072:
        size *= 2
    now = time.monotonic()
    before, until = _loaded.get(model, (0, 0.0))
    size = max(size, running, before if now < until else 0)
    _loaded[model] = (size, now + KEEP_ALIVE_SECONDS)
    return size


def _sent(req: ChatRequest) -> int:
    """Caractères envoyés. Ollama tronque en silence au-delà de num_ctx : tout ce qui part compte, outils compris."""
    sent = sum(len(m.content) + 3600 * len(m.images) for m in req.messages)
    sent += sum(len(str(c.arguments)) for m in req.messages for c in m.tool_calls)
    return sent + sum(len(t.name) + len(t.description) + len(json.dumps(t.parameters)) for t in req.tools)


class OllamaProvider(Provider):
    name = "ollama"
    is_local = True

    async def awake(self) -> bool:
        """Vrai si le PC répond maintenant."""
        up, until = _seen.get(self.base_url, (False, 0.0))
        if time.monotonic() < until:
            return up
        try:
            async with asyncio.timeout(LINK_TIMEOUT if self.base_url == pc_link.URL else PULSE_TIMEOUT):
                await self._get("/api/version")
            up = True
        except (TimeoutError, ProviderError):
            up = False
        _seen[self.base_url] = (up, time.monotonic() + (UP_SECONDS if up else DOWN_SECONDS))
        return up

    async def list_models(self) -> list[ModelInfo]:
        data = await self._get("/api/tags")
        out = []
        for m in data.get("models", []):
            model_id = m.get("model") or m["name"]
            # Les modèles « cloud » d'Ollama s'exécutent à distance : ils ne sont pas locaux.
            if m.get("remote_host") or m.get("remote_model") or model_id.endswith(("-cloud", ":cloud")):
                continue
            show = await self._post("/api/show", {"model": model_id})
            raw_caps = set(show.get("capabilities") or [])
            if "embedding" in raw_caps and "completion" not in raw_caps:
                continue
            info = show.get("model_info") or {}
            ctx = next((v for k, v in info.items() if k.endswith(".context_length")), None)
            caps = {"json"} | (raw_caps & {"tools", "vision"})
            if "thinking" in raw_caps:
                caps |= {"reasoning", "effort_none"}
            params = next((v for k, v in info.items() if k == "general.parameter_count"), 0) or 0
            out.append(
                ModelInfo(
                    provider=self.name,
                    model_id=model_id,
                    name=model_id,
                    capabilities=caps,
                    modalities={"text", "image"} if "vision" in caps else {"text"},
                    context_window=ctx,
                    reasoning_level=1 if "reasoning" in caps else 0,
                    # Heuristique : 1 Md de paramètres ≈ 0,25 ; 70 Md ≈ 0,6.
                    quality=min(0.65, 0.25 + 0.05 * max(0, (params / 1e9)) ** 0.46),
                    is_local=True,
                )
            )
        return out

    async def _running(self, model: str) -> int:
        """Contexte du modèle déjà chargé, ou 0."""
        try:
            async with asyncio.timeout(LINK_TIMEOUT):
                found = (await self._get("/api/ps")).get("models") or []
        except (TimeoutError, ProviderError):  # compagnon 0.9.0
            return 0
        size = next((m.get("context_length") for m in found if model in (m.get("model"), m.get("name"))), 0)
        return size if isinstance(size, int) and 0 < size <= 131072 else 0

    async def load(self, model: str) -> None:
        """Charge le modèle sans rien lui demander."""
        size = _context(model, 0, await self._running(model))
        body = {"model": model, "messages": [], "stream": False, "keep_alive": KEEP_ALIVE_SECONDS}
        await self._post("/api/chat", body | {"options": {"num_ctx": size}})

    def fits(self, req: ChatRequest) -> bool:
        """Vrai si la demande tient dans le contexte de départ, et ne fera donc pas recharger le modèle."""
        room = SHORT_ROOM if req.max_tokens <= SHORT_REPLY else LONG_ROOM if req.max_tokens <= 8192 else 8192
        return _sent(req) / _density.get(req.model, DENSITY) + min(req.max_tokens, room) <= SMALLEST_CONTEXT

    def payload(self, req: ChatRequest, running: int = 0, roomy: bool = False) -> dict[str, Any]:
        messages = []
        for m in req.messages:
            item: dict[str, Any] = {"role": m.role, "content": m.content}
            if m.images:
                item["images"] = [i.data_b64 for i in m.images]
            if m.tool_calls:
                item["tool_calls"] = [
                    {"function": {"name": c.name, "arguments": c.arguments}} for c in m.tool_calls
                ]
            if m.role == "tool":
                item["tool_name"] = m.tool_name
            messages.append(item)
        sent = _sent(req)
        read = int(sent / _density.get(req.model, DENSITY))
        # Une réponse courte se contente de la place qui reste : agrandir le contexte ferait tout recharger.
        # Au-delà, le modèle déborde de la carte graphique : il est rechargé, puis écrit deux fois moins vite.
        longest = SHORT_ROOM if req.max_tokens <= SHORT_REPLY else LONG_ROOM if req.max_tokens <= 8192 else 8192
        room = min(req.max_tokens, FULL_ROOM if roomy else longest)
        size = _context(req.model, read + room, running)
        body: dict[str, Any] = {
            "model": req.model,
            "messages": messages,
            "stream": True,
            "keep_alive": KEEP_ALIVE_SECONDS,
            "options": {
                "num_predict": min(req.max_tokens, max(size - read, room)),
                "num_ctx": size,
                "temperature": 0.3,  # réglage de l'essai du 30 décembre 2026
            },
        }
        if req.effort == "none":
            body["think"] = False
        if req.tools:
            body["tools"] = [
                {
                    "type": "function",
                    "function": {"name": t.name, "description": t.description, "parameters": t.parameters},
                }
                for t in req.tools
            ]
        if req.json_mode:
            body["format"] = "json"
        return body

    def _learn(self, req: ChatRequest, body: dict[str, Any], done: dict[str, Any]) -> None:
        read = int(done.get("prompt_eval_count") or 0)
        ratio = _sent(req) / read if read else 0.0
        if read > 1000 and 2.5 < ratio < 4.5 and not any(m.images for m in req.messages):
            _density[req.model] = min(ratio * 0.96, _density.get(req.model, 9.0))

        def ms(name: str) -> int:
            return int(done.get(f"{name}_duration") or 0) // 1_000_000

        log.info("modele_pc", contexte=body["options"]["num_ctx"], lus=read, ecrits=int(done.get("eval_count") or 0),
                 chargement_ms=ms("load"), lecture_ms=ms("prompt_eval"), ecriture_ms=ms("eval"))  # fmt: skip

    async def stream_chat(self, req: ChatRequest, again: bool = False, roomy: bool = False) -> AsyncIterator[StreamEvent]:
        calls: list[ToolCall] = []
        wrote = False
        body = self.payload(req, await self._running(req.model), roomy)
        async for line in self._lines("/api/chat", body):
            if not line.strip():
                continue
            chunk = json.loads(line)
            if chunk.get("error"):
                if MALFORMED.search(str(chunk["error"])) and (wrote or not again):
                    # Le modèle a répondu, mais son appel d'outil est mal écrit : ce qu'il a dit reste valable.
                    log.warning("appel_mal_ecrit", modele=req.model)
                    if not wrote:
                        async for ev in self.stream_chat(req, again=True):
                            yield ev
                        return
                    yield Completed("tool_calls" if calls else "stop", calls)
                    return
                raise ProviderError(self.name, "unavailable")
            msg = chunk.get("message") or {}
            if msg.get("content") and not roomy:  # refaite : le début est déjà affiché
                wrote = True
                yield TextDelta(msg["content"])
            for c in msg.get("tool_calls") or []:
                fn = c["function"]
                calls.append(ToolCall(f"call_{uuid.uuid4().hex[:12]}", fn["name"], fn.get("arguments") or {}))
            if chunk.get("done"):
                self._learn(req, body, chunk)
                cut = chunk.get("done_reason") == "length" and not calls and req.tools
                if cut and SHORT_REPLY < req.max_tokens <= 8192 and body["options"]["num_predict"] < FULL_ROOM and not roomy:
                    async for ev in self.stream_chat(req, again, roomy=True):
                        yield ev
                    return
                yield Usage(
                    int(chunk.get("prompt_eval_count") or 0), int(chunk.get("eval_count") or 0), None
                )
                reason = "length" if chunk.get("done_reason") == "length" else "stop"
                yield Completed("tool_calls" if calls else reason, calls)  # type: ignore[arg-type]
                return
        raise ProviderError(self.name, "unavailable")

    async def embed(self, model: str, texts: list[str]) -> list[list[float]]:
        data = await self._post("/api/embed", {"model": model, "input": texts})
        return data["embeddings"]
