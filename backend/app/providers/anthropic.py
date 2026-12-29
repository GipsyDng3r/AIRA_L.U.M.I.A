"""API Messages d'Anthropic, en accès direct."""

import json
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Any

from app.providers.base import (
    ChatRequest,
    Completed,
    ModelInfo,
    Provider,
    ProviderError,
    StreamEvent,
    TextDelta,
    Thinking,
    ToolCall,
    Usage,
    parse_arguments,
)

FINISH = {
    "end_turn": "stop",
    "stop_sequence": "stop",
    "max_tokens": "length",
    "model_context_window_exceeded": "length",
    "tool_use": "tool_calls",
    "refusal": "refusal",
}


class AnthropicProvider(Provider):
    name = "anthropic"

    def headers(self) -> dict[str, str]:
        return {"x-api-key": self.api_key or "", "anthropic-version": "2023-06-01"}

    async def list_models(self) -> list[ModelInfo]:
        data = await self._get("/v1/models", limit=1000)
        out = []
        for m in data.get("data", []):
            if m.get("lifecycle") == "retired":
                continue
            raw = m.get("capabilities") or {}

            def ok(key: str, raw: dict[str, Any] = raw) -> bool:
                return bool((raw.get(key) or {}).get("supported"))

            caps = {"tools"}
            caps |= {"vision"} if ok("image_input") else set()
            caps |= {"json"} if ok("structured_outputs") else set()
            caps |= {"reasoning"} if ok("thinking") else set()
            out.append(
                ModelInfo(
                    provider=self.name,
                    model_id=m["id"],
                    name=m.get("display_name") or m["id"],
                    capabilities=caps,
                    modalities={"text", "image"} if "vision" in caps else {"text"},
                    context_window=m.get("max_input_tokens") or None,
                    max_output=m.get("max_tokens") or None,
                    reasoning_level=2 if "reasoning" in caps else 0,
                    released_at=datetime.fromisoformat(m["created_at"]) if m.get("created_at") else None,
                )
            )
        return out

    def payload(self, req: ChatRequest) -> dict[str, Any]:
        system = "\n\n".join(m.content for m in req.messages if m.role == "system")
        if req.json_mode:
            system += "\n\nRéponds uniquement avec un objet JSON valide, sans texte autour ni balises."
        messages: list[dict[str, Any]] = []

        def push(role: str, blocks: list[dict[str, Any]]) -> None:
            if not blocks:
                return
            if messages and messages[-1]["role"] == role:
                messages[-1]["content"] += blocks
            else:
                messages.append({"role": role, "content": blocks})

        for m in req.messages:
            if m.role == "system":
                continue
            if m.role == "tool":
                shown = [
                    {"type": "image", "source": {"type": "base64", "media_type": i.mime, "data": i.data_b64}}
                    for i in m.images
                ]
                content = [{"type": "text", "text": m.content}, *shown] if shown else m.content
                push("user", [{"type": "tool_result", "tool_use_id": m.tool_call_id, "content": content}])
                continue
            if m.role == "assistant" and m.extra.get("anthropic_blocks"):
                # Blocs d'origine, raisonnement signé compris : l'API exige qu'ils reviennent inchangés.
                push("assistant", list(m.extra["anthropic_blocks"]))
                continue
            blocks: list[dict[str, Any]] = [
                {"type": "image", "source": {"type": "base64", "media_type": i.mime, "data": i.data_b64}}
                for i in m.images
            ]
            if m.content.strip():
                blocks.append({"type": "text", "text": m.content})
            blocks += [
                {"type": "tool_use", "id": c.id, "name": c.name, "input": c.arguments} for c in m.tool_calls
            ]
            push(m.role, blocks)
        body: dict[str, Any] = {
            "model": req.model,
            "max_tokens": req.max_tokens,
            "messages": messages,
            "stream": True,
        }
        if system.strip():
            body["system"] = system
        if req.tools:
            body["tools"] = [
                {"name": t.name, "description": t.description, "input_schema": t.parameters}
                for t in req.tools
            ]
        return body

    async def stream_chat(self, req: ChatRequest) -> AsyncIterator[StreamEvent]:
        blocks: dict[int, dict[str, Any]] = {}
        partial: dict[int, str] = {}
        usage = Usage()
        finish: str | None = None
        async for ev in self._sse("/v1/messages", self.payload(req)):
            kind = ev.get("type")
            if kind == "error":
                raise ProviderError(self.name, "unavailable")
            if kind == "message_start":
                u = ev["message"].get("usage") or {}
                usage.input_tokens = sum(
                    int(u.get(k) or 0)
                    for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")
                )
            elif kind == "content_block_start":
                blocks[ev["index"]] = dict(ev["content_block"])
                partial[ev["index"]] = ""
            elif kind == "content_block_delta":
                d, b = ev["delta"], blocks[ev["index"]]
                if d["type"] == "text_delta":
                    b["text"] = b.get("text", "") + d["text"]
                    yield TextDelta(d["text"])
                elif d["type"] == "input_json_delta":
                    partial[ev["index"]] += d["partial_json"]
                elif d["type"] == "thinking_delta":
                    b["thinking"] = b.get("thinking", "") + d["thinking"]
                    yield Thinking()
                elif d["type"] == "signature_delta":
                    b["signature"] = d["signature"]
            elif kind == "message_delta":
                finish = (ev.get("delta") or {}).get("stop_reason") or finish
                usage.output_tokens = int((ev.get("usage") or {}).get("output_tokens") or 0)
        if finish is None:
            raise ProviderError(self.name, "unavailable")
        calls = []
        for i, b in sorted(blocks.items()):
            if b["type"] == "tool_use":
                b["input"] = parse_arguments(partial[i])
                calls.append(ToolCall(b["id"], b["name"], b["input"]))
        yield usage
        kept = [b for _, b in sorted(blocks.items()) if b["type"] != "text" or b.get("text")]
        extra = {"anthropic_blocks": json.loads(json.dumps(kept))} if calls else {}
        yield Completed(FINISH.get(finish, "stop"), calls, extra)  # type: ignore[arg-type]
