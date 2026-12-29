"""API Gemini (generateContent), en accès direct."""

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

UNSUPPORTED_SCHEMA_KEYS = {"additionalProperties", "$schema", "$id", "$defs", "title", "default", "examples"}


def clean_schema(schema: Any) -> Any:
    if isinstance(schema, dict):
        return {
            k: ({p: clean_schema(v) for p, v in val.items()} if k == "properties" else clean_schema(val))
            for k, val in schema.items()
            if k not in UNSUPPORTED_SCHEMA_KEYS
        }
    return [clean_schema(s) for s in schema] if isinstance(schema, list) else schema


class GeminiProvider(Provider):
    name = "gemini"

    def headers(self) -> dict[str, str]:
        return {"x-goog-api-key": self.api_key or ""}

    async def list_models(self) -> list[ModelInfo]:
        data = await self._get("/models", pageSize=1000)
        out = []
        for m in data.get("models", []):
            model_id = m["name"].removeprefix("models/")
            if "generateContent" not in m.get("supportedGenerationMethods", []):
                continue
            if not model_id.startswith("gemini-") or any(x in model_id for x in ("image", "tts", "audio")):
                continue
            thinking = bool(m.get("thinking"))
            out.append(
                ModelInfo(
                    provider=self.name,
                    model_id=model_id,
                    name=m.get("displayName") or model_id,
                    capabilities={"tools", "json", "vision"} | ({"reasoning"} if thinking else set()),
                    modalities={"text", "image"},
                    context_window=m.get("inputTokenLimit"),
                    max_output=m.get("outputTokenLimit"),
                    reasoning_level=2 if thinking else 0,
                )
            )
        return out

    def payload(self, req: ChatRequest) -> dict[str, Any]:
        system = "\n\n".join(m.content for m in req.messages if m.role == "system")
        contents: list[dict[str, Any]] = []
        for m in req.messages:
            if m.role == "system":
                continue
            if m.role == "tool":
                role = "user"
                parts: list[dict[str, Any]] = [
                    {"functionResponse": {"name": m.tool_name, "response": {"result": m.content}}}
                ]
                parts += [{"inlineData": {"mimeType": i.mime, "data": i.data_b64}} for i in m.images]
            else:
                role = "model" if m.role == "assistant" else "user"
                parts = [{"inlineData": {"mimeType": i.mime, "data": i.data_b64}} for i in m.images]
                if m.content:
                    parts.append({"text": m.content})
                parts += [{"functionCall": {"name": c.name, "args": c.arguments}, **c.extra} for c in m.tool_calls]
            if not parts:
                continue
            if contents and contents[-1]["role"] == role:
                contents[-1]["parts"] += parts
            else:
                contents.append({"role": role, "parts": parts})
        body: dict[str, Any] = {
            "contents": contents,
            "generationConfig": {"maxOutputTokens": req.max_tokens},
        }
        if system.strip():
            body["systemInstruction"] = {"parts": [{"text": system}]}
        if req.json_mode:
            body["generationConfig"]["responseMimeType"] = "application/json"
        if req.tools:
            body["tools"] = [
                {
                    "functionDeclarations": [
                        {
                            "name": t.name,
                            "description": t.description,
                            **({"parameters": s} if (s := clean_schema(t.parameters)).get("properties") else {}),
                        }
                        for t in req.tools
                    ]
                }
            ]
        return body

    async def stream_chat(self, req: ChatRequest) -> AsyncIterator[StreamEvent]:
        usage, calls = Usage(), []
        finish = None
        path = f"/models/{req.model}:streamGenerateContent?alt=sse"
        async for chunk in self._sse(path, self.payload(req)):
            if (chunk.get("promptFeedback") or {}).get("blockReason"):
                finish = "SAFETY"
            if u := chunk.get("usageMetadata"):
                usage.input_tokens = int(u.get("promptTokenCount") or 0)
                usage.output_tokens = int(u.get("candidatesTokenCount") or 0) + int(
                    u.get("thoughtsTokenCount") or 0
                )
            for cand in chunk.get("candidates") or []:
                for part in (cand.get("content") or {}).get("parts") or []:
                    if fc := part.get("functionCall"):
                        sig = part.get("thoughtSignature")
                        calls.append(
                            ToolCall(
                                fc.get("id") or f"call_{uuid.uuid4().hex[:12]}",
                                fc["name"],
                                fc.get("args") or {},
                                {"thoughtSignature": sig} if sig else {},
                            )
                        )
                    elif part.get("text") and not part.get("thought"):
                        yield TextDelta(part["text"])
                finish = cand.get("finishReason") or finish
        if finish is None:
            raise ProviderError(self.name, "unavailable")
        yield usage
        reason = {"STOP": "stop", "MAX_TOKENS": "length"}.get(finish, "refusal")
        yield Completed("tool_calls" if calls else reason, calls)  # type: ignore[arg-type]
