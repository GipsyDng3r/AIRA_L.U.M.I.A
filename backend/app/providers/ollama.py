"""Modèles locaux via Ollama. Aucune requête ne quitte l'hôte configuré."""

import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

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


class OllamaProvider(Provider):
    name = "ollama"
    is_local = True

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
                caps.add("reasoning")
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

    def payload(self, req: ChatRequest) -> dict[str, Any]:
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
        chars = sum(len(m.content) for m in req.messages)
        body: dict[str, Any] = {
            "model": req.model,
            "messages": messages,
            "stream": True,
            # Ollama tronque en silence au-delà de num_ctx : on le dimensionne à la demande.
            "options": {
                "num_predict": req.max_tokens,
                "num_ctx": max(4096, min(131072, chars // 3 + req.max_tokens + 512)),
            },
        }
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

    async def stream_chat(self, req: ChatRequest) -> AsyncIterator[StreamEvent]:
        calls: list[ToolCall] = []
        async for line in self._lines("/api/chat", self.payload(req)):
            if not line.strip():
                continue
            chunk = json.loads(line)
            if chunk.get("error"):
                raise ProviderError(self.name, "unavailable")
            msg = chunk.get("message") or {}
            if msg.get("content"):
                yield TextDelta(msg["content"])
            for c in msg.get("tool_calls") or []:
                fn = c["function"]
                calls.append(ToolCall(f"call_{uuid.uuid4().hex[:12]}", fn["name"], fn.get("arguments") or {}))
            if chunk.get("done"):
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
