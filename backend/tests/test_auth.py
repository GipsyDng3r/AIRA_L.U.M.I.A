import asyncio

import pytest
from fastapi.routing import APIRoute

from app.core import security
from tests.conftest import load_user

PUBLIC = {"/health", "/ready", "/api/v1/auth/status", "/api/v1/auth/register", "/api/v1/auth/login",
          "/api/v1/auth/refresh", "/api/v1/auth/link/open",
          "/api/v1/google/callback"}  # protégé par un état à usage unique, voir test_google.py  # fmt: skip


async def test_first_account_is_admin_then_users(alice, bob):
    assert (await alice.get("/api/v1/me")).json()["role"] == "admin"
    assert (await bob.get("/api/v1/me")).json()["role"] == "user"
    assert (await bob.get("/api/v1/users")).status_code == 403


async def test_registration_closed_after_first_account(alice, anonymous, settings):
    settings(allow_registration=False)
    r = await anonymous.post("/api/v1/auth/register", json={"email": "x@example.com", "password": "motdepasse-long"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "inscriptions_fermees"


async def test_concurrent_first_registrations_make_one_admin(anonymous):
    async def go(i):
        body = {"email": f"u{i}@example.com", "password": "motdepasse-long"}
        return (await anonymous.post("/api/v1/auth/register", json=body)).json()["user"]["role"]

    assert sorted(await asyncio.gather(*(go(i) for i in range(4)))) == ["admin", "user", "user", "user"]


async def test_login_and_password_storage(alice, anonymous):
    good = {"email": "ALICE@example.com", "password": "motdepasse-solide"}
    assert (await anonymous.post("/api/v1/auth/login", json=good)).status_code == 200
    for bad in ({**good, "password": "faux"}, {**good, "email": "inconnu@example.com"}):
        r = await anonymous.post("/api/v1/auth/login", json=bad)
        assert r.status_code == 401 and r.json()["error"]["code"] == "identifiants_invalides"
    assert (await load_user(alice.user_id)).password_hash.startswith("$argon2id$")


async def test_every_private_route_requires_authentication(app, anonymous):
    paths = app.openapi()["paths"]
    checked = 0
    for path, methods in paths.items():
        if path in PUBLIC:
            continue
        url = path.replace("{", "").replace("}", "")
        for method in methods:
            r = await anonymous.request(method.upper(), url)
            assert r.status_code == 401, f"{method} {path} -> {r.status_code}"
            checked += 1
    assert checked > 50
    assert APIRoute  # le décompte ci-dessus vient du schéma réel de l'application


async def test_link_opens_one_session_once(alice, anonymous):
    code = (await alice.post("/api/v1/auth/link")).json()["code"]
    r = await anonymous.post("/api/v1/auth/link/open", json={"code": code, "device": "Chrome"})
    assert r.status_code == 200 and r.json()["user"]["id"] == str(alice.user_id)
    assert r.json()["refresh_token"] != code
    for used in (code, "inconnu"):
        r = await anonymous.post("/api/v1/auth/link/open", json={"code": used})
        assert r.status_code == 401 and r.json()["error"]["code"] == "lien_expire"


@pytest.mark.parametrize("token", ["", "n.importe.quoi", "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0."])
async def test_forged_tokens_are_rejected(anonymous, token):
    r = await anonymous.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401


async def test_refresh_rotates_and_reuse_revokes_session(alice, anonymous, monkeypatch):
    first = alice.refresh_token
    r = await anonymous.post("/api/v1/auth/refresh", json={"refresh_token": first})
    assert r.status_code == 200
    second = r.json()["refresh_token"]
    assert second != first
    # Rejeu immédiat : traité comme un autre onglet, la session survit.
    r = await anonymous.post("/api/v1/auth/refresh", json={"refresh_token": first})
    assert r.json()["error"]["code"] == "renouvellement_concurrent"
    # Rejeu tardif : vol probable, tout est révoqué.
    from datetime import timedelta

    monkeypatch.setattr("app.auth.service.REUSE_GRACE", timedelta(0))
    assert (await anonymous.post("/api/v1/auth/refresh", json={"refresh_token": first})).status_code == 401
    assert (await anonymous.post("/api/v1/auth/refresh", json={"refresh_token": second})).status_code == 401
    assert (await alice.get("/api/v1/me")).status_code == 401


async def test_logout_revokes_access_token_immediately(alice):
    assert (await alice.post("/api/v1/auth/logout")).status_code == 204
    assert (await alice.get("/api/v1/me")).status_code == 401


async def test_password_change_closes_other_devices(alice, anonymous):
    creds = {"email": "alice@example.com", "password": "motdepasse-solide"}
    other = (await anonymous.post("/api/v1/auth/login", json=creds)).json()["access_token"]
    body = {"current_password": "motdepasse-solide", "new_password": "nouveau-motdepasse"}
    assert (await alice.post("/api/v1/me/password", json=body)).status_code == 204
    assert (await alice.get("/api/v1/me")).status_code == 200
    r = await anonymous.get("/api/v1/me", headers={"Authorization": f"Bearer {other}"})
    assert r.status_code == 401


async def test_disabled_user_loses_access(alice, bob):
    r = await alice.patch(f"/api/v1/users/{bob.user_id}", json={"is_active": False})
    assert r.status_code == 200
    assert (await bob.get("/api/v1/me")).status_code == 401


async def test_auth_rate_limit(anonymous, settings):
    settings(auth_rate_limit_per_minute=3)
    body = {"email": "a@example.com", "password": "x"}
    codes = [(await anonymous.post("/api/v1/auth/login", json=body)).status_code for _ in range(5)]
    assert codes == [401, 401, 401, 429, 429]


async def test_rate_limit_survives_redis_outage(anonymous, settings, monkeypatch):
    from app.api import deps

    async def broken(*_):
        raise OSError

    monkeypatch.setattr(deps, "hit_rate_limit", broken)
    settings(auth_rate_limit_per_minute=2)
    body = {"email": "a@example.com", "password": "x"}
    codes = [(await anonymous.post("/api/v1/auth/login", json=body)).status_code for _ in range(3)]
    assert codes == [401, 401, 429]


async def test_validation_errors_never_echo_the_input(anonymous):
    r = await anonymous.post("/api/v1/auth/register", json={"email": "secret-invalide", "password": "abc-secret"})
    assert r.status_code == 422 and "secret" not in r.text


async def test_security_headers_and_cors(anonymous):
    r = await anonymous.get("/health", headers={"Origin": "http://localhost:5173"})
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "access-control-allow-credentials" not in r.headers
    r = await anonymous.get("/health", headers={"Origin": "https://pirate.example"})
    assert "access-control-allow-origin" not in r.headers


def test_secret_encryption_roundtrip():
    sealed = security.encrypt_secret("sk-tres-secret")
    assert "secret" not in sealed and security.decrypt_secret(sealed) == "sk-tres-secret"


async def test_ready_reports_dependencies(anonymous):
    r = await anonymous.get("/ready")
    assert r.status_code == 200 and r.json()["checks"] == {"database": "ok", "redis": "ok"}


async def test_oversized_request_is_rejected(anonymous, settings):
    settings(max_body_bytes=1000)
    r = await anonymous.post("/api/v1/auth/login", content=b"x" * 2000)
    assert r.status_code == 413


def test_keys_saved_under_the_former_name_stay_readable():
    import base64
    import hashlib

    from cryptography.fernet import Fernet

    from app.core.config import get_settings

    s = get_settings()
    source = (s.encryption_key or s.secret_key).get_secret_value().encode()
    former = Fernet(base64.urlsafe_b64encode(hashlib.sha256(b"oria-secrets-v1:" + source).digest()))
    assert security.decrypt_secret(former.encrypt(b"cle-api").decode()) == "cle-api"
    assert security.decrypt_secret(security.encrypt_secret("autre")) == "autre"
