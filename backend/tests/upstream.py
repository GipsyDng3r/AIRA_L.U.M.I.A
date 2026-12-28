"""Fournisseurs simulés au niveau HTTP : les vrais adaptateurs sont donc exercés de bout en bout."""

import base64
import json
from collections import deque
from dataclasses import dataclass, field

import httpx


@dataclass
class Reply:
    text: str = "Réponse de test."
    tools: list = field(default_factory=list)  # [(nom, arguments)]
    finish: str = "stop"
    status: int = 200
    cost: float | None = 0.0012
    tokens: tuple = (100, 50)
    body: str = ""


def model(mid, prompt, completion, intelligence=None, coding=None, vision=False, tools=True, context=200_000, **extra):
    arch = {"input_modalities": ["text", "image"] if vision else ["text"], "output_modalities": ["text"]}
    params = ["max_tokens", "response_format"] + (["tools"] if tools else [])
    return {
        "id": mid, "name": mid, "created": 1790000000, "context_length": context, "architecture": arch,
        "pricing": {"prompt": str(prompt), "completion": str(completion)}, "supported_parameters": params,
        "top_provider": {"max_completion_tokens": 32000},
        "benchmarks": {"artificial_analysis": {"intelligence_index": intelligence, "coding_index": coding}}, **extra,
    }  # fmt: skip


CATALOG = [
    model("petit/leger", 0.0000001, 0.0000004, 25, 20),
    model("moyen/polyvalent", 0.000002, 0.00001, 55, 50, vision=True),
    model("anthropic/claude-opus-9.1", 0.000005, 0.000025, 70, 75, vision=True),
    model("sans/outils", 0.0000002, 0.0000005, 40, 30, tools=False),
    model("routeur/auto", -1, -1),
    model("~alias/latest", 0.000001, 0.000001, 60),
    model("moyen/polyvalent:batch", 0.000001, 0.000005, 55),
    model("gratuit/modele:free", 0, 0, 50),
    model("openrouter/free", 0, 0),
]
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


def image_offer(price=0.02, unit="image"):
    return {
        "supported_parameters": {
            "aspect_ratio": {"type": "enum", "values": ["1:1", "9:16"]}, "resolution": {"values": ["1K", "2K"]},
            "input_references": {"type": "range", "min": 0, "max": 10},
        },
        "pricing": [{"billable": "output_image", "unit": unit, "cost_usd": price},
                    {"billable": "input_image", "unit": "image", "cost_usd": 0.008}],
    }  # fmt: skip


LOCAL = {"models": [{"name": "llama-local:8b", "model": "llama-local:8b"}]}


class Upstream:
    def __init__(self):
        self.replies: deque[Reply] = deque()
        self.default = Reply()
        self.requests: list[tuple[str, str, dict]] = []
        self.catalog = list(CATALOG)
        self.local = {"models": []}
        self.down: set[str] = set()
        self.bad_key = False
        self.images: deque[httpx.Response] = deque()
        self.image_price = 0.02

    def queue(self, *replies):
        self.replies.extend(r if isinstance(r, Reply) else Reply(r) for r in replies)

    @property
    def chats(self):
        """Corps des appels de génération, avec l'hôte appelé."""
        return [(h, b) for h, p, b in self.requests if "chat" in p or p.endswith("/messages") or "generate" in p]

    @property
    def drawings(self):
        return [b for _, p, b in self.requests if p == "/api/v1/images"]

    def hosts(self):
        return {h for h, _, _ in self.requests}

    def handle(self, request: httpx.Request) -> httpx.Response:
        host, path = request.url.host, request.url.path
        body = json.loads(request.content) if request.content else {}
        self.requests.append((host, path, body))
        if host in self.down:
            raise httpx.ConnectError("panne simulée", request=request)
        if host == "127.0.0.1":
            return self.ollama(path, body)
        if path == "/api/v1/key":
            return httpx.Response(401 if self.bad_key else 200, json={"data": {}})
        if path == "/api/v1/models":
            return httpx.Response(200, json={"data": self.catalog})
        if path.startswith("/api/v1/images/models/"):
            return httpx.Response(200, json={"data": {"endpoints": [image_offer(self.image_price)]}})
        if path == "/api/v1/images":
            data = {"data": [{"b64_json": base64.b64encode(PNG).decode()}], "usage": {"cost": 0.021}}
            return self.images.popleft() if self.images else httpx.Response(200, json=data)
        if host == "api.1min.ai" and path == "/openai/v1/models":
            ids = ("polyvalent", "claude-opus-9-1", "inconnu")
            return httpx.Response(200, json={"data": [{"id": i, "owned_by": "x"} for i in ids]})
        if path == "/v1/models" and "anthropic" in host:
            caps = {k: {"supported": True} for k in ("image_input", "structured_outputs", "thinking")}
            item = {"id": "claude-opus-9-1", "display_name": "Claude Opus 9.1", "capabilities": caps,
                    "max_input_tokens": 500000, "max_tokens": 64000, "lifecycle": "active"}  # fmt: skip
            return httpx.Response(200, json={"data": [item], "has_more": False})
        if path.endswith("/embeddings"):
            data = [{"index": i, "embedding": embed(t)} for i, t in enumerate(body["input"])]
            return httpx.Response(200, json={"data": data})
        if path.endswith("/chat/completions"):
            return self.openai(self.next())
        if path.endswith("/messages"):
            return self.anthropic(self.next())
        return httpx.Response(404, json={"error": "inconnu"})

    def next(self) -> Reply:
        return self.replies.popleft() if self.replies else self.default

    def openai(self, r: Reply) -> httpx.Response:
        if r.status != 200:
            return httpx.Response(r.status, text=r.body or '{"error": "simulée"}')
        chunks = [{"choices": [{"delta": {"content": r.text[i : i + 9]}}]} for i in range(0, len(r.text), 9)]
        for i, (name, args) in enumerate(r.tools):
            raw = json.dumps(args)
            fn = {"index": i, "id": f"call_{len(self.requests)}_{i}", "function": {"name": name, "arguments": raw[:5]}}
            chunks.append({"choices": [{"delta": {"tool_calls": [fn]}}]})
            chunks.append({"choices": [{"delta": {"tool_calls": [{"index": i, "function": {"arguments": raw[5:]}}]}}]})
        finish = "tool_calls" if r.tools else r.finish
        usage = {"prompt_tokens": r.tokens[0], "completion_tokens": r.tokens[1]}
        if r.cost is not None:
            usage["cost"] = r.cost
        chunks.append({"choices": [{"delta": {}, "finish_reason": finish}]})
        chunks.append({"choices": [{"delta": {"content": ""}, "finish_reason": finish}], "usage": usage})
        if r.finish == "coupure":
            chunks = chunks[:-2]
        raw_sse = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"
        return httpx.Response(200, text=raw_sse, headers={"content-type": "text/event-stream"})

    def anthropic(self, r: Reply) -> httpx.Response:
        if r.status != 200:
            return httpx.Response(r.status, text=r.body or "{}")
        events = [
            {"type": "message_start", "message": {"usage": {"input_tokens": r.tokens[0]}}},
            {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "hum"}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": "sig"}},
            {"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}},
            {"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": r.text}},
        ]
        for i, (name, args) in enumerate(r.tools, 2):
            block = {"type": "tool_use", "id": f"toolu_{i}", "name": name, "input": {}}
            events.append({"type": "content_block_start", "index": i, "content_block": block})
            delta = {"type": "input_json_delta", "partial_json": json.dumps(args)}
            events.append({"type": "content_block_delta", "index": i, "delta": delta})
        stop = "tool_use" if r.tools else "end_turn"
        usage = {"output_tokens": r.tokens[1]}
        events.append({"type": "message_delta", "delta": {"stop_reason": stop}, "usage": usage})
        return httpx.Response(200, text="".join(f"event: x\ndata: {json.dumps(e)}\n\n" for e in events))

    def ollama(self, path, body) -> httpx.Response:
        if path == "/api/tags":
            return httpx.Response(200, json=self.local)
        if path == "/api/show":
            info = {"general.parameter_count": 8e9, "llama.context_length": 128000}
            return httpx.Response(200, json={"capabilities": ["completion", "tools"], "model_info": info})
        if path == "/api/embed":
            return httpx.Response(200, json={"embeddings": [embed(t)[:4] for t in body["input"]]})
        r = self.next()
        calls = [{"function": {"name": n, "arguments": a}} for n, a in r.tools]
        lines = [{"message": {"content": r.text, "tool_calls": calls}, "done": False},
                 {"message": {"content": ""}, "done": True, "done_reason": "stop",
                  "prompt_eval_count": r.tokens[0], "eval_count": r.tokens[1]}]  # fmt: skip
        return httpx.Response(200, text="\n".join(json.dumps(x) for x in lines))


THEMES = [("chat", "félin", "minou"), ("voiture", "automobile", "moteur"), ("python", "code", "programme")]


def embed(text: str) -> list[float]:
    """Vecteurs jouets : les synonymes d'un même thème sont proches."""
    low = text.lower()
    return [float(sum(w in low for w in words)) for words in THEMES] + [0.05, 0.01]
