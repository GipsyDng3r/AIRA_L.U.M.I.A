"""Hachage, jetons et chiffrement symétrique des secrets."""

import base64
import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.core.config import get_settings
from app.core.errors import AiraError, Unauthorized

_hasher = PasswordHasher()
# Vérifié quand le compte n'existe pas, pour que la durée ne révèle pas l'existence d'une adresse.
DUMMY_HASH = _hasher.hash(secrets.token_hex(16))


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return _hasher.verify(hashed, password)
    except (VerificationError, InvalidHashError):
        return False


def create_access_token(user_id: uuid.UUID, session_id: uuid.UUID) -> tuple[str, int]:
    s = get_settings()
    ttl = s.access_token_minutes * 60
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "sid": str(session_id),
        "typ": "access",
        "iat": now,
        "exp": now + timedelta(seconds=ttl),
    }
    return jwt.encode(payload, s.secret_key.get_secret_value(), algorithm="HS256"), ttl


def decode_access_token(token: str) -> tuple[uuid.UUID, uuid.UUID]:
    try:
        data = jwt.decode(
            token,
            get_settings().secret_key.get_secret_value(),
            algorithms=["HS256"],
            options={"require": ["exp", "sub", "sid"]},
        )
        if data.get("typ") != "access":
            raise Unauthorized("Jeton invalide")
        return uuid.UUID(data["sub"]), uuid.UUID(data["sid"])
    except (jwt.PyJWTError, ValueError) as exc:
        raise Unauthorized("Session expirée ou jeton invalide") from exc


def new_refresh_token() -> tuple[str, str]:
    token = secrets.token_urlsafe(48)
    return token, hash_token(token)


def hash_token(token: str) -> str:
    key = get_settings().secret_key.get_secret_value().encode()
    return hmac.new(key, token.encode(), hashlib.sha256).hexdigest()


def _fernet() -> MultiFernet:
    s = get_settings()
    source = (s.encryption_key or s.secret_key).get_secret_value().encode()
    # La seconde relit les clés enregistrées avant la 0.11.0, quand le projet s'appelait encore ainsi.
    labels = (b"aira-secrets-v1:", b"oria-secrets-v1:")
    return MultiFernet([Fernet(base64.urlsafe_b64encode(hashlib.sha256(x + source).digest())) for x in labels])


def encrypt_secret(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt_secret(value: str) -> str:
    try:
        return _fernet().decrypt(value.encode()).decode()
    except InvalidToken as exc:
        raise AiraError(
            "Un secret enregistré ne peut plus être déchiffré : la clé de chiffrement a changé.",
            code="secret_illisible",
        ) from exc
