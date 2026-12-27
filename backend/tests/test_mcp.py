"""Vrai serveur MCP (HTTP) lancé sur la machine de test."""

import asyncio
import socket
import uuid

import pytest
import uvicorn
from mcp import types
from mcp.server.mcpserver import MCPServer
from sqlalchemy import select

from app.database.session import session_maker
from app.models import McpServer
from app.tools.base import ToolContext, authorize, execute
from app.tools.mcp import all_tools
from tests.conftest import wait_until
from tests.test_tools import approval


@pytest.fixture
async def mcp_url(settings):
    server = MCPServer("notes")
    written = []

    @server.tool(annotations=types.ToolAnnotations(read_only_hint=True))
    def lire(sujet: str) -> str:
        """Lit une note."""
        return f"note sur {sujet}"

    @server.tool()
    def ecrire(texte: str) -> str:
        """Écrit une note."""
        written.append(texte)
        return "écrit"

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    web = uvicorn.Server(uvicorn.Config(server.streamable_http_app(), port=port, log_level="error"))
    task = asyncio.create_task(web.serve())
    await wait_until(lambda: asyncio.sleep(0, web.started))
    settings(mcp_allowed_private_hosts=f"127.0.0.1:{port}")
    yield f"http://127.0.0.1:{port}/mcp"
    web.should_exit = True
    await task


async def test_connect_authorize_and_call(alice, bob, mcp_url):
    r = await alice.post("/api/v1/mcp-servers", json={"name": "Mes notes", "url": mcp_url, "headers": {"X-Cle": "sec-ret"}})
    assert r.status_code == 201, r.text
    server = r.json()
    assert server["tools"] == ["lire", "ecrire"] and server["has_headers"] and "sec-ret" not in r.text
    async with session_maker()() as db:
        assert "sec-ret" not in (await db.execute(select(McpServer.encrypted_headers))).scalar_one()
        tools = await all_tools(db, alice.user_id)
        assert not any(n.startswith("mcp__") for n in await all_tools(db, bob.user_id))
    read, write = tools["mcp__mes_notes__lire"], tools["mcp__mes_notes__ecrire"]
    ctx = ToolContext(alice.user_id, agent="recherche")
    assert authorize(ctx, read, {"sujet": "x"}, None).verdict == "ask"
    assert authorize(ctx, read, {"sujet": "x"}, "allow").verdict == "allow"
    assert authorize(ctx, write, {"texte": "x"}, "allow").verdict == "ask"
    local = ToolContext(alice.user_id, "local", "recherche")
    assert authorize(local, read, {"sujet": "x"}, "allow").verdict == "deny"

    args = {"texte": "bonjour"}
    mission, ok = await approval(alice.user_id, write.name, args)
    ctx = ToolContext(alice.user_id, agent="recherche", mission_id=mission)
    assert "REFUSÉE" in await execute(ctx, write, args)
    assert "écrit" in await execute(ctx, write, args, ok)

    await alice.patch(f"/api/v1/mcp-servers/{server['id']}", json={"enabled": False})
    async with session_maker()() as db:
        assert write.name not in await all_tools(db, alice.user_id)


async def test_private_or_dead_servers_are_refused(alice, settings):
    body = {"name": "x", "url": "http://127.0.0.1:9/mcp"}
    assert (await alice.post("/api/v1/mcp-servers", json=body)).json()["error"]["code"] == "adresse_interdite"
    settings(mcp_allowed_private_hosts="127.0.0.1:9")
    assert (await alice.post("/api/v1/mcp-servers", json=body)).json()["error"]["code"] == "mcp_injoignable"
    assert (await alice.get("/api/v1/mcp-servers")).json() == []


async def test_servers_are_isolated(alice, bob, mcp_url):
    s = (await alice.post("/api/v1/mcp-servers", json={"name": "n", "url": mcp_url})).json()
    assert (await bob.get("/api/v1/mcp-servers")).json() == []
    assert (await bob.delete(f"/api/v1/mcp-servers/{s['id']}")).status_code == 404
    assert uuid.UUID(s["id"])
