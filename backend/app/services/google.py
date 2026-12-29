"""Gmail et Google Agenda, en lecture seule, avec le projet Google Cloud de l'utilisateur.

Ce qui est lu ici ne part que vers Gemini, en direct (voir `enforce_mail`). Un mail vient de l'extérieur : son texte n'est
qu'une donnée, et la conversation retire les outils du PC et de la maison dès qu'il est lu.
"""

import asyncio
import base64
import binascii
import datetime as dt
import hashlib
import json
import re
import secrets
import time
import uuid
from typing import Any
from urllib.parse import quote, urlencode
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import OriaError
from app.core.redis import get_redis
from app.core.security import decrypt_secret, encrypt_secret
from app.database.session import session_maker
from app.models import GoogleAccount
from app.providers.registry import get_providers, http_client

AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN = "https://oauth2.googleapis.com/token"  # noqa: S105 : une adresse, pas un secret
REVOKE = "https://oauth2.googleapis.com/revoke"
GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"
CALENDAR = "https://www.googleapis.com/calendar/v3"
MAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly"
CALENDARS_SCOPE = "https://www.googleapis.com/auth/calendar.calendarlist.readonly"
# Lecture seule, et rien de plus : ni envoi, ni suppression, ni réglage.
SCOPES = (MAIL_SCOPE, EVENTS_SCOPE, CALENDARS_SCOPE)
CALLBACK = "/api/v1/google/callback"
STATE_SECONDS = 600
MAX_TEXT = 12_000  # caractères d'un mail
MAX_EVENTS = 60
MAX_CALENDARS = 12

_access: dict[uuid.UUID, tuple[str, float]] = {}  # jetons d'une heure, jamais écrits


class NotLinked(OriaError):
    status, code = 409, "google_non_relie"


async def account(db: AsyncSession, user_id: uuid.UUID) -> GoogleAccount | None:
    return (await db.execute(select(GoogleAccount).where(GoogleAccount.user_id == user_id))).scalar_one_or_none()


async def access(user_id: uuid.UUID) -> tuple[frozenset[str], bool]:
    """Droits accordés par l'utilisateur, et présence d'une clé Gemini, seule à pouvoir lire le résultat."""
    async with session_maker()() as db:
        a = await account(db, user_id)
        if a is None or not a.encrypted_token:
            return frozenset(), False
        return frozenset(a.scopes.split()), "gemini" in await get_providers(db)


# --- Connexion ---------------------------------------------------------------------------------------


def _key(state: str) -> str:
    return "oria:google:" + hashlib.sha256(state.encode()).hexdigest()


async def begin(a: GoogleAccount, redirect_uri: str) -> str:
    """Adresse de la page de Google. L'état, à usage unique, est le seul lien entre le retour et l'utilisateur."""
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
    kept = {"user": str(a.user_id), "redirect_uri": redirect_uri, "verifier": verifier}
    await get_redis().set(_key(state), json.dumps(kept), ex=STATE_SECONDS)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return f"{AUTHORIZE}?" + urlencode({
        "client_id": a.client_id, "redirect_uri": redirect_uri, "response_type": "code", "scope": " ".join(SCOPES),
        "access_type": "offline", "prompt": "consent", "state": state,
        "code_challenge": challenge, "code_challenge_method": "S256",
    })  # fmt: skip


async def finish(state: str, code: str) -> str:
    """Échange le code reçu de Google contre un accès durable. Renvoie l'adresse du compte relié."""
    kept = await get_redis().getdel(_key(state))
    if not kept:
        raise OriaError("Cette demande a expiré. Recommence depuis les paramètres d'Aira.")
    start = json.loads(kept)
    async with session_maker()() as db:
        a = await account(db, uuid.UUID(start["user"]))
        if a is None:
            raise NotLinked("Le projet Google n'est plus enregistré dans Aira.")
        data = await _token({
            "grant_type": "authorization_code", "code": code, "redirect_uri": start["redirect_uri"],
            "code_verifier": start["verifier"], "client_id": a.client_id,
            "client_secret": decrypt_secret(a.encrypted_secret),
        })  # fmt: skip
        granted = set(str(data.get("scope", "")).split()) & set(SCOPES)
        if not data.get("refresh_token") or not granted & {MAIL_SCOPE, EVENTS_SCOPE}:
            raise OriaError("Aucun accès n'a été accordé. Recommence, et coche les cases des mails et de l'agenda.")
        email = ""
        if MAIL_SCOPE in granted:
            email = str((await _get(data["access_token"], f"{GMAIL}/profile")).get("emailAddress", ""))
        a.encrypted_token, a.scopes, a.email = encrypt_secret(data["refresh_token"]), " ".join(sorted(granted)), email[:320]
        _access.pop(a.user_id, None)
        await db.commit()
    return email


async def disconnect(db: AsyncSession, a: GoogleAccount) -> None:
    """Retire l'accès chez Google, puis l'oublie ici, même si Google ne répond pas."""
    if a.encrypted_token:
        try:
            await http_client().post(REVOKE, data={"token": decrypt_secret(a.encrypted_token)}, timeout=10)
        except httpx.HTTPError:
            pass
    _access.pop(a.user_id, None)
    await db.delete(a)
    await db.commit()


async def _token(form: dict[str, str]) -> dict[str, Any]:
    try:
        r = await http_client().post(TOKEN, data=form, timeout=20)
        data = r.json()
    except (httpx.HTTPError, ValueError):
        raise OriaError("Google ne répond pas. Réessaie dans un instant.") from None
    if r.status_code != 200:
        reason = data.get("error") if isinstance(data, dict) else None
        if reason == "invalid_grant":
            raise NotLinked("Google a retiré l'accès. Relie à nouveau ton compte dans les paramètres d'Aira.")
        if reason in ("invalid_client", "unauthorized_client"):
            raise OriaError("Google refuse l'identifiant ou le code secret du projet. Vérifie-les dans les paramètres.")
        raise OriaError("Google a refusé la connexion.")
    return data


async def _bearer(user_id: uuid.UUID) -> str:
    known = _access.get(user_id)
    if known and known[1] > time.monotonic():
        return known[0]
    async with session_maker()() as db:
        a = await account(db, user_id)
        if a is None or not a.encrypted_token:
            raise NotLinked("Aucun compte Google n'est relié à Aira.")
        form = {"grant_type": "refresh_token", "refresh_token": decrypt_secret(a.encrypted_token),
                "client_id": a.client_id, "client_secret": decrypt_secret(a.encrypted_secret)}  # fmt: skip
        try:
            data = await _token(form)
        except NotLinked:
            a.encrypted_token = None  # l'interface propose alors de relier à nouveau
            await db.commit()
            raise
    _access[user_id] = (data["access_token"], time.monotonic() + int(data.get("expires_in", 3600)) - 120)
    return str(data["access_token"])


async def _get(token: str, url: str, **params: Any) -> dict[str, Any]:
    try:
        r = await http_client().get(url, params=params, headers={"Authorization": f"Bearer {token}"}, timeout=20)
    except httpx.HTTPError:
        raise OriaError("Google ne répond pas. Réessaie dans un instant.") from None
    if r.status_code == 404:
        raise OriaError("Introuvable chez Google.")
    if r.status_code == 403 and re.search("SERVICE_DISABLED|accessNotConfigured", r.text):
        raise OriaError("L'API Gmail ou Google Calendar n'est pas activée dans le projet Google Cloud.")
    if r.status_code == 429:
        raise OriaError("Google limite les demandes. Réessaie dans une minute.")
    if r.status_code != 200:
        raise OriaError(f"Google a refusé la demande ({r.status_code}).")
    data: dict[str, Any] = r.json()
    return data


# --- Mails -------------------------------------------------------------------------------------------


def _headers(message: dict[str, Any]) -> dict[str, str]:
    return {h["name"].lower(): h["value"] for h in (message.get("payload") or {}).get("headers") or []}


def _when(message: dict[str, Any]) -> str:
    stamp = dt.datetime.fromtimestamp(int(message.get("internalDate", 0)) / 1000, _zone("Europe/Paris"))
    return stamp.strftime("%Y-%m-%d %H:%M")


async def search_mail(user_id: uuid.UUID, query: str, limit: int) -> str:
    token = await _bearer(user_id)
    found = (await _get(token, f"{GMAIL}/messages", q=query, maxResults=limit)).get("messages") or []
    if not found:
        return "Aucun mail ne correspond."
    params = {"format": "metadata", "metadataHeaders": ["From", "Subject"]}
    messages = await asyncio.gather(*(_get(token, f"{GMAIL}/messages/{m['id']}", **params) for m in found[:limit]))
    lines = []
    for m in messages:
        h = _headers(m)
        unread = ", non lu" if "UNREAD" in (m.get("labelIds") or []) else ""
        lines.append(f"[id {m['id']}] {_when(m)}{unread}\nDe : {h.get('from', '?')}\n"
                     f"Objet : {h.get('subject', '(sans objet)')}\nDébut : {str(m.get('snippet', ''))[:200]}")  # fmt: skip
    return "\n\n".join(lines)


def _bodies(part: dict[str, Any], texts: dict[str, list[str]], files: list[str]) -> None:
    if name := part.get("filename"):
        files.append(str(name)[:120])
    elif (kind := part.get("mimeType")) in ("text/plain", "text/html"):
        raw = str((part.get("body") or {}).get("data") or "")
        try:
            data = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
        except binascii.Error:
            data = b""
        texts.setdefault(kind, []).append(data.decode("utf-8", "replace"))  # Gmail convertit les textes en UTF-8
    for child in part.get("parts") or []:
        _bodies(child, texts, files)


async def read_mail(user_id: uuid.UUID, message_id: str) -> str:
    from app.tools.builtin import html_text

    m = await _get(await _bearer(user_id), f"{GMAIL}/messages/{quote(message_id, safe='')}", format="full")
    texts: dict[str, list[str]] = {}
    files: list[str] = []
    _bodies(m.get("payload") or {}, texts, files)
    plain = "\n".join(texts.get("text/plain", [])).strip()
    body = plain or "\n".join(html_text(t) for t in texts.get("text/html", [])).strip()
    body = re.sub(r"\n{3,}", "\n\n", body)
    h = _headers(m)
    head = f"De : {h.get('from', '?')}\nÀ : {h.get('to', '?')}\nDate : {_when(m)}\n"
    head += f"Objet : {h.get('subject', '(sans objet)')}"
    joined = f"\nPièces jointes, non lues : {', '.join(files[:20])}" if files else ""
    more = "\n[… mail coupé]" if len(body) > MAX_TEXT else ""
    return f"{head}{joined}\n\n{body[:MAX_TEXT] or '(mail sans texte)'}{more}"


# --- Agenda ------------------------------------------------------------------------------------------


def _zone(name: str) -> dt.tzinfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return dt.UTC


def _day(text: str) -> dt.date:
    try:
        return dt.date.fromisoformat(text)
    except ValueError:
        raise OriaError("Donne les dates au format AAAA-MM-JJ.") from None


async def read_agenda(user_id: uuid.UUID, start: str, end: str, query: str) -> str:
    first, last = _day(start), _day(end)
    if last < first or (last - first).days > 370:
        raise OriaError("La période doit aller d'un jour à l'autre, sur un an au plus.")
    token = await _bearer(user_id)
    try:
        calendars = (await _get(token, f"{CALENDAR}/users/me/calendarList", maxResults=100)).get("items") or []
    except NotLinked:
        raise
    except OriaError:  # liste refusée par l'utilisateur : l'agenda principal reste lisible
        calendars = [{"id": "primary", "primary": True, "selected": True}]
    main: dict[str, Any] = next((c for c in calendars if c.get("primary")), {})
    zone = _zone(main.get("timeZone") or "Europe/Paris")
    window = {
        "timeMin": dt.datetime.combine(first, dt.time(), zone).isoformat(),
        "timeMax": dt.datetime.combine(last + dt.timedelta(days=1), dt.time(), zone).isoformat(),
        "singleEvents": "true", "orderBy": "startTime", "maxResults": MAX_EVENTS, **({"q": query} if query else {}),
    }  # fmt: skip
    shown = [c for c in calendars if c.get("selected") or c.get("primary")][:MAX_CALENDARS]
    pages = await asyncio.gather(
        *(_get(token, f"{CALENDAR}/calendars/{quote(c['id'], safe='')}/events", **window) for c in shown),
        return_exceptions=True,
    )
    events, missing = [], 0
    for c, page in zip(shown, pages, strict=True):
        if isinstance(page, BaseException):
            missing += 1
            continue
        for e in page.get("items") or []:
            if e.get("status") != "cancelled":
                events.append(_event(e, "" if c.get("primary") else str(c.get("summary", "")), zone))
    if missing and missing == len(shown):
        raise OriaError("Google Agenda n'a pas pu être lu.")
    events.sort()
    lines = [text for _, text in events[:MAX_EVENTS]] or ["Rien de prévu sur cette période."]
    if len(events) > MAX_EVENTS:
        lines.append(f"[… {len(events) - MAX_EVENTS} autres : réduis la période]")
    if missing:
        lines.append(f"[{missing} agendas n'ont pas répondu : dis que la liste est incomplète]")
    return "\n".join(lines)


def _event(e: dict[str, Any], calendar: str, zone: dt.tzinfo) -> tuple[str, str]:
    begin, end = e.get("start") or {}, e.get("end") or {}
    if "dateTime" in begin:
        a, b = (dt.datetime.fromisoformat(x["dateTime"]).astimezone(zone) for x in (begin, end))
        when = f"{a:%Y-%m-%d %H:%M}-{b:%H:%M}" if a.date() == b.date() else f"{a:%Y-%m-%d %H:%M} au {b:%Y-%m-%d %H:%M}"
    else:
        # Google donne le lendemain comme fin d'une journée entière.
        until = (dt.date.fromisoformat(end.get("date", begin["date"])) - dt.timedelta(days=1)).isoformat()
        when = f"{begin['date']} (journée)" if until <= begin["date"] else f"{begin['date']} au {until} (journées)"
    parts = [when, str(e.get("summary") or "(sans titre)")[:200]]
    if e.get("location"):
        parts.append(f"lieu : {str(e['location'])[:200]}")
    if calendar:
        parts.append(f"agenda {calendar[:60]}")
    if e.get("description"):
        parts.append(f"note : {re.sub(r'<[^>]+>|[ ]+', ' ', str(e['description']))[:300]}")
    return when, " | ".join(parts)
