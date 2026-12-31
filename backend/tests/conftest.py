"""Tests d'intégration sur un vrai PostgreSQL et un vrai Redis. Seuls les fournisseurs d'IA sont simulés."""

import os

worker = os.environ.get("PYTEST_XDIST_WORKER", "main")
ADMIN_URL = os.environ.get("TEST_DATABASE_URL", "postgresql://aira:aira@localhost:5432/aira_test")
DB_NAME = f"aira_test_{worker}"
DB_URL = ADMIN_URL.rsplit("/", 1)[0] + f"/{DB_NAME}"
REDIS_DB = 1 + (int(worker.removeprefix("gw")) if worker.startswith("gw") else 14)
for key in list(os.environ):
    if key.endswith(("_API_KEY", "_TOKEN")) or key.startswith(("LANGFUSE_", "SMTP_")):
        del os.environ[key]  # aucun test ne doit pouvoir joindre un vrai service
os.environ.update(
    ENVIRONMENT="test",
    SECRET_KEY="test-" + "k" * 40,
    DATABASE_URL=DB_URL,
    REDIS_URL=os.environ.get("TEST_REDIS_URL", "redis://localhost:6379") + f"/{REDIS_DB}",
    ALLOW_REGISTRATION="true",
    AUTH_RATE_LIMIT_PER_MINUTE="1000",
    RATE_LIMIT_PER_MINUTE="5000",
    OPENROUTER_API_KEY="cle-openrouter-de-test",
    OLLAMA_BASE_URL="http://127.0.0.1:11434",
    LOCAL_FIRST="false",  # les tests de cette priorité l'activent
    DATA_DIR=f"/tmp/aira-tests-{worker}",
)

import asyncio  # noqa: E402
import json  # noqa: E402
import uuid  # noqa: E402

import httpx  # noqa: E402
import psycopg  # noqa: E402
import pytest  # noqa: E402
from sqlalchemy import select, text  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.redis import get_redis  # noqa: E402
from app.database.session import session_maker  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models import Base, User  # noqa: E402
from app.providers import credit, ollama  # noqa: E402
from app.providers import registry as provider_registry  # noqa: E402
from app.router.registry import refresh_registry  # noqa: E402
from app.services import images, llm  # noqa: E402
from app.tools import weather  # noqa: E402
from tests.upstream import LOCAL, Upstream  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def database():
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f'DROP DATABASE IF EXISTS "{DB_NAME}" WITH (FORCE)')
        c.execute(f'CREATE DATABASE "{DB_NAME}"')
    from app.migrate import main

    main()  # les tests passent par les vraies migrations
    yield


@pytest.fixture(autouse=True)
async def clean(database):
    async with session_maker()() as db:
        tables = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
        await db.execute(text(f"TRUNCATE {tables} CASCADE"))
        await db.commit()
    await get_redis().flushdb()
    yield


@pytest.fixture
def settings(monkeypatch):
    """Modifie la configuration le temps d'un test."""

    def change(**values):
        for k, v in values.items():
            monkeypatch.setattr(get_settings(), k, v)

    return change


@pytest.fixture(autouse=True)
def upstream(monkeypatch):
    fake = Upstream()
    monkeypatch.setattr(images, "_offers", {})
    monkeypatch.setattr(llm, "_observed", {})
    monkeypatch.setattr(llm, "_down", {})
    monkeypatch.setattr(llm, "_refused", {})
    monkeypatch.setattr(ollama, "_loaded", {})
    monkeypatch.setattr(ollama, "_seen", {})
    credit.forget()
    monkeypatch.setattr(weather, "_cache", {})
    monkeypatch.setattr(provider_registry, "_client", httpx.AsyncClient(transport=httpx.MockTransport(fake.handle)))
    return fake


@pytest.fixture
async def registry(upstream):
    async with session_maker()() as db:
        return await refresh_registry(db)


@pytest.fixture
async def local_registry(upstream):
    """Registre comprenant aussi un modèle Ollama."""
    upstream.local = LOCAL
    async with session_maker()() as db:
        return await refresh_registry(db)


@pytest.fixture(scope="session")
def app():
    return create_app()


class Client(httpx.AsyncClient):
    user_id: uuid.UUID
    refresh_token: str

    async def stream_events(self, path, body):
        """Envoie un message et renvoie la liste (événement, données)."""
        r = await self.post(path, json=body)
        assert r.status_code == 200, r.text
        return parse_sse(r.text)

    async def conversation(self, **values):
        r = await self.post("/api/v1/conversations", json=values)
        assert r.status_code == 201, r.text
        return r.json()

    async def say(self, conversation_id, content, **extra):
        return await self.stream_events(
            f"/api/v1/conversations/{conversation_id}/messages", {"content": content, **extra}
        )


def parse_sse(raw):
    out = []
    for block in raw.split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.split("\n") if ": " in line and not line.startswith(":"))
        if "event" in lines:
            out.append((lines["event"], json.loads(lines["data"])))
    return out


def event(events, name):
    return next((d for e, d in events if e == name), None)


@pytest.fixture
async def anonymous(app):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as c:
        yield c


@pytest.fixture
async def make_user(app):
    clients = []

    async def make(email="alice@example.com", password="motdepasse-solide"):
        c = Client(transport=httpx.ASGITransport(app), base_url="http://test")
        r = await c.post("/api/v1/auth/register", json={"email": email, "password": password})
        assert r.status_code == 201, r.text
        c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
        c.user_id = uuid.UUID(r.json()["user"]["id"])
        c.refresh_token = r.json()["refresh_token"]
        clients.append(c)
        return c

    yield make
    for c in clients:
        await c.aclose()


@pytest.fixture
async def alice(make_user):
    return await make_user()


@pytest.fixture
async def bob(alice, make_user):
    return await make_user("bob@example.com")


async def load_user(user_id):
    async with session_maker()() as db:
        return (await db.execute(select(User).where(User.id == user_id))).scalar_one()


async def wait_until(check, timeout=10):
    async with asyncio.timeout(timeout):
        while not (value := await check()):
            await asyncio.sleep(0.05)
    return value
