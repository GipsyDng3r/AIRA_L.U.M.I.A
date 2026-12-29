"""Connexion du compte Google : projet de l'utilisateur, accord en lecture seule, retrait."""

from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse

from app.api.deps import CurrentUser, Db
from app.core.errors import AiraError
from app.core.logging import error_info, log
from app.core.security import encrypt_secret
from app.models import AuditLog, GoogleAccount
from app.providers.registry import get_providers
from app.schemas.api import GoogleProjectIn
from app.services import google

router = APIRouter(tags=["google"])
public = APIRouter(tags=["google"])

PAGE = """<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Aira</title><style>body{{font:18px/1.5 system-ui;margin:0;min-height:100vh;display:grid;place-items:center;
background:#12101d;color:#f4f1ff}}main{{max-width:26rem;padding:2rem}}</style><main><h1>{title}</h1><p>{text}</p></main></html>"""


def redirect_uri(request: Request) -> str:
    """Adresse à inscrire chez Google : celle par laquelle l'utilisateur joint son serveur, toujours en HTTPS."""
    host = request.headers.get("host", "")
    scheme = "http" if host.split(":")[0] in ("localhost", "127.0.0.1") else "https"
    return f"{scheme}://{host}{google.CALLBACK}"


@router.get("/google")
async def state(user: CurrentUser, request: Request, db: Db) -> dict[str, Any]:
    """État de la connexion. Le code secret et l'accès ne sont jamais renvoyés."""
    a = await google.account(db, user.id)
    scopes = a.scopes.split() if a else []
    return {
        "project": bool(a), "linked": bool(a and a.encrypted_token), "email": a.email if a else "",
        "mail": google.MAIL_SCOPE in scopes, "agenda": google.EVENTS_SCOPE in scopes,
        "gemini": "gemini" in await get_providers(db), "redirect_uri": redirect_uri(request),
    }  # fmt: skip


@router.put("/google/project", status_code=204)
async def set_project(body: GoogleProjectIn, user: CurrentUser, db: Db) -> None:
    """Le code secret est chiffré et n'est jamais renvoyé par l'API."""
    if old := await google.account(db, user.id):
        await google.disconnect(db, old)  # l'accès appartenait à l'ancien projet
    secret = encrypt_secret(body.client_secret.strip())
    db.add(GoogleAccount(user_id=user.id, client_id=body.client_id.strip(), encrypted_secret=secret))
    db.add(AuditLog(user_id=user.id, action="projet_google_enregistre", data={}))
    await db.commit()


@router.post("/google/link")
async def link(user: CurrentUser, request: Request, db: Db) -> dict[str, str]:
    """Adresse de la page d'accord de Google, valable dix minutes."""
    a = await google.account(db, user.id)
    if a is None:
        raise google.NotLinked("Enregistre d'abord l'identifiant et le code secret de ton projet Google.")
    return {"url": await google.begin(a, redirect_uri(request))}


@router.delete("/google", status_code=204)
async def unlink(user: CurrentUser, db: Db) -> None:
    """Retire l'accès chez Google et oublie le projet."""
    if a := await google.account(db, user.id):
        await google.disconnect(db, a)
        db.add(AuditLog(user_id=user.id, action="compte_google_retire", data={}))
        await db.commit()


@public.get("/google/callback", response_class=HTMLResponse)
async def callback(state: str = "", code: str = "", error: str = "") -> HTMLResponse:
    """Retour de Google. Sans session : seul l'état à usage unique désigne l'utilisateur."""
    title, text, status = "Compte Google relié", "Tu peux fermer cette page et revenir à Aira.", 200
    try:
        if error or not code:
            raise AiraError("L'accord n'a pas été donné. Rien n'a été relié.")
        await google.finish(state, code)
    except AiraError as exc:
        title, text, status = "Connexion interrompue", exc.message, 400
    except Exception as exc:
        log.error("google_en_echec", **error_info(exc))
        title, text, status = "Connexion interrompue", "Le serveur d'Aira a rencontré un problème. Réessaie.", 500
    headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
    return HTMLResponse(PAGE.format(title=title, text=text), status, headers)
