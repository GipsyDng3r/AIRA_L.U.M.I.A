"""Application FastAPI."""

import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import structlog
from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import text
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.agents.runner import close_pool
from app.api import accounts, conversations, google, missions, pc, platform
from app.api.deps import current_user
from app.core import telemetry
from app.core.background import drain
from app.core.config import get_settings
from app.core.errors import AiraError
from app.core.logging import configure_logging, error_info, log
from app.core.redis import close_redis, get_redis
from app.database.session import dispose_engine, get_engine
from app.providers.registry import close_http_client


class EdgeMiddleware:
    """Identifiant de requête, en-têtes de sécurité, taille maximale et journal d'accès sans contenu."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request_id, started, status = uuid.uuid4().hex[:16], time.monotonic(), 500
        structlog.contextvars.clear_contextvars()
        structlog.contextvars.bind_contextvars(request_id=request_id)
        headers = dict(scope["headers"])
        limit = get_settings().max_body_bytes
        length = headers.get(b"content-length", b"0")
        if not length.isdigit() or int(length) > limit:
            response = JSONResponse({"error": {"code": "trop_volumineux", "message": "Requête trop volumineuse."}}, 413)
            return await response(scope, receive, send)
        received = 0

        async def bounded() -> Message:
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise AiraError("Requête trop volumineuse.", code="trop_volumineux")
            return message

        async def wrapped(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message["headers"] = [
                    *message.get("headers", []),
                    (b"x-request-id", request_id.encode()),
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-frame-options", b"DENY"),
                    (b"referrer-policy", b"no-referrer"),
                ]
            await send(message)

        try:
            await self.app(scope, bounded, wrapped)
        finally:
            route = scope.get("route")
            # Le modèle de route, jamais l'URL réelle : les paramètres de recherche sont du contenu.
            path = getattr(route, "path", "(hors route)")
            if path not in ("/health", "/ready"):
                ms = int((time.monotonic() - started) * 1000)
                log.info("requete", method=scope["method"], route=path, status=status, ms=ms)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    yield
    await drain()
    telemetry.flush()
    await close_http_client()
    await close_pool()
    await close_redis()
    await dispose_engine()


def failure(status: int, code: str, message: str, details: Any = None) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message, "details": details or {}}}, status)


def create_app() -> FastAPI:
    s = get_settings()
    configure_logging(s.log_level)
    docs = s.environment != "production"
    app = FastAPI(
        title="AIRA L.U.M.I.A", version=s.app_version, lifespan=lifespan,
        docs_url="/docs" if docs else None, redoc_url=None, openapi_url="/openapi.json" if docs else None,
    )  # fmt: skip

    @app.exception_handler(AiraError)
    async def aira_error(_: Request, exc: AiraError) -> JSONResponse:
        return failure(exc.status, exc.code, exc.message, exc.details)

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, exc: HTTPException) -> JSONResponse:
        return failure(exc.status_code, "erreur_http", str(exc.detail))

    @app.exception_handler(RequestValidationError)
    @app.exception_handler(ValidationError)
    async def invalid(_: Request, exc: RequestValidationError | ValidationError) -> JSONResponse:
        # Sans « input » : la valeur refusée peut contenir un message ou un mot de passe.
        fields = [{"field": ".".join(str(p) for p in e["loc"]), "problem": e["type"]} for e in exc.errors()]
        return failure(422, "donnees_invalides", "Certaines données sont invalides.", {"fields": fields[:20]})

    @app.exception_handler(Exception)
    async def unexpected(_: Request, exc: Exception) -> JSONResponse:
        log.error("erreur_interne", **error_info(exc))
        return failure(500, "erreur_interne", "Une erreur interne est survenue.")

    app.add_middleware(EdgeMiddleware)
    # Pas de cookie, donc pas d'identifiants ambiants : le CSRF n'a pas de prise.
    app.add_middleware(
        CORSMiddleware, allow_origins=s.cors_origin_list, allow_credentials=False, max_age=600,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-File-Name", "Last-Event-ID"],
        expose_headers=["X-Request-Id", "Content-Disposition"],
    )  # fmt: skip

    @app.get("/health", tags=["système"])
    async def health() -> dict[str, Any]:
        # `features` : ce qu'une application peut utiliser sans comparer des numéros de version.
        features = ["device", "control", "music", "topics", "link", "local", "character", "voice"]
        return {"status": "ok", "version": s.app_version, "features": features}

    @app.get("/ready", tags=["système"])
    async def ready() -> JSONResponse:
        checks = {}
        for name, probe in (("database", _database), ("redis", _redis)):
            try:
                await probe()
                checks[name] = "ok"
            except Exception as exc:
                log.error("dependance_indisponible", dependency=name, **error_info(exc))
                checks[name] = "indisponible"
        ok = all(v == "ok" for v in checks.values())
        return JSONResponse({"status": "ok" if ok else "degrade", "checks": checks}, 200 if ok else 503)

    app.include_router(accounts.router, prefix="/api/v1")
    app.include_router(google.public, prefix="/api/v1")
    app.include_router(pc.router, prefix="/api/v1")  # chaque route exige l'administrateur
    # Défense en profondeur : l'authentification est exigée ici même si une route l'oubliait.
    private = APIRouter(prefix="/api/v1", dependencies=[Depends(current_user)])
    for module in (conversations, platform, missions, google):
        private.include_router(module.router)
    app.include_router(private)
    return app


async def _database() -> None:
    async with get_engine().connect() as c:
        await c.execute(text("SELECT 1"))


async def _redis() -> None:
    await get_redis().ping()  # type: ignore[misc]


app = create_app()
