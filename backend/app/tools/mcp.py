"""Extensions MCP. Les outils distants sont tenus pour non fiables et soumis à validation."""

import json
import re
import uuid
from typing import Any

import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NexusError
from app.core.logging import error_info, log
from app.core.security import decrypt_secret
from app.models import McpServer
from app.tools.base import Risk, ToolContext, ToolSpec
from app.tools.builtin import ANALYST, BUILTIN, DEV, RESEARCH
from app.tools.net import check_mcp_url

MCP_AGENTS = frozenset({RESEARCH, DEV, ANALYST})


def server_headers(server: McpServer) -> dict[str, str]:
    return json.loads(decrypt_secret(server.encrypted_headers)) if server.encrypted_headers else {}


async def _with_client(url: str, headers: dict[str, str], action: Any) -> Any:
    await check_mcp_url(url)
    try:
        # Pas de redirection : elle pourrait contourner le contrôle d'adresse.
        async with httpx2.AsyncClient(headers=headers, timeout=60, follow_redirects=False) as http:
            async with Client(streamable_http_client(url, http_client=http), read_timeout_seconds=60) as client:
                return await action(client)
    except NexusError:
        raise
    except Exception as exc:
        log.warning("mcp_en_echec", **error_info(exc))
        raise NexusError("Le serveur MCP ne répond pas correctement.", code="mcp_injoignable") from exc


async def discover(url: str, headers: dict[str, str]) -> list[dict[str, Any]]:
    async def action(client: Client) -> list[dict[str, Any]]:
        out, cursor = [], None
        for _ in range(20):
            page = await client.list_tools(cursor=cursor)
            for t in page.tools:
                raw = t.model_dump(mode="json", by_alias=True)
                hints = raw.get("annotations") or {}
                out.append(
                    {
                        "name": t.name,
                        "description": (t.description or "")[:1000],
                        "schema": raw.get("inputSchema") or {"type": "object", "properties": {}},
                        # Indication déclarée par le serveur : elle ne dispense jamais de la validation.
                        "read_only": bool(hints.get("readOnlyHint")),
                    }
                )
            cursor = page.next_cursor
            if not cursor:
                break
        return out[:200]

    return await _with_client(url, headers, action)


def tool_name(slug: str, name: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", f"mcp__{slug}__{name}")[:64]


def _spec(server: McpServer, tool: dict[str, Any]) -> ToolSpec:
    server_id: uuid.UUID = server.id
    remote = tool["name"]

    async def handler(ctx: ToolContext, args: dict[str, Any]) -> str:
        from app.database.session import session_maker

        async with session_maker()() as db:
            s = (
                await db.execute(
                    select(McpServer).where(
                        McpServer.id == server_id, McpServer.user_id == ctx.user_id, McpServer.enabled
                    )
                )
            ).scalar_one_or_none()
            if s is None:
                raise NexusError("Ce serveur MCP n'est plus disponible.")
            url, headers = s.url, server_headers(s)

        async def action(client: Client) -> str:
            r = await client.call_tool(remote, args)
            text = "\n".join(getattr(c, "text", "") or f"[contenu {c.type}]" for c in r.content)
            return f"ERREUR : {text}" if r.is_error else text

        return await _with_client(url, headers, action)

    risk: Risk = "medium" if tool.get("read_only") else "high"
    return ToolSpec(
        name=tool_name(server.slug, remote), label=f"{server.name} : {remote}",
        description=tool["description"] or remote, parameters=tool["schema"], permissions=[f"mcp:{server.slug}"],
        risk=risk, handler=handler, external=True, agents=MCP_AGENTS,
        conditions="Outil fourni par un serveur MCP externe ; validation obligatoire sauf lecture autorisée.",
    )  # fmt: skip


async def all_tools(db: AsyncSession, user_id: uuid.UUID) -> dict[str, ToolSpec]:
    tools = dict(BUILTIN)
    rows = await db.execute(select(McpServer).where(McpServer.user_id == user_id, McpServer.enabled))
    for server in rows.scalars():
        for t in server.tools:
            spec = _spec(server, t)
            tools.setdefault(spec.name, spec)
    return tools
