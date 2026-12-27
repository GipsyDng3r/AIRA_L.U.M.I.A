"""Logs structurés JSON. Règle : aucun contenu utilisateur ni secret ne doit y figurer."""

import logging
import re
import sys
from collections.abc import MutableMapping
from typing import Any

import structlog

SENSITIVE_KEYS = re.compile(
    r"(content|prompt|message_text|text|body|response|query|args|arguments|password|token|secret|api_?key|"
    r"authorization|cookie|email|headers)$",
    re.I,
)
SECRET_VALUES = [
    re.compile(r"\b(sk|pk|rk)-[A-Za-z0-9_\-]{12,}"),
    re.compile(r"\bAIza[0-9A-Za-z_\-]{20,}"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"),
    re.compile(r"\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+"),
    re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._\-]{8,}"),
    re.compile(r"(?<=://)[^/\s:@]+:[^/\s@]+(?=@)"),
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"),
]


def scrub(value: str) -> str:
    for pattern in SECRET_VALUES:
        value = pattern.sub("[masqué]", value)
    return value


def _redact(value: Any, key: str = "") -> Any:
    if key and SENSITIVE_KEYS.search(key) and value is not None:
        return "[masqué]"
    if isinstance(value, dict):
        return {k: _redact(v, str(k)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_redact(v) for v in value]
    return scrub(value) if isinstance(value, str) else value


def redact_processor(_: Any, __: str, event: MutableMapping[str, Any]) -> MutableMapping[str, Any]:
    return {k: (scrub(v) if k == "event" and isinstance(v, str) else _redact(v, k)) for k, v in event.items()}


def configure_logging(level: str = "INFO") -> None:
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            redact_processor,
            structlog.processors.JSONRenderer(ensure_ascii=False),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(logging.getLevelNamesMapping()[level.upper()]),
        cache_logger_on_first_use=False,
    )
    logging.basicConfig(stream=sys.stdout, level=logging.WARNING, format="%(message)s", force=True)
    # Ces bibliothèques journalisent des URL ou des charges utiles.
    for noisy in ("httpx", "httpx2", "httpcore", "sqlalchemy.engine", "uvicorn.access", "mcp"):
        logging.getLogger(noisy).setLevel(logging.ERROR)


def error_info(exc: BaseException) -> dict[str, str]:
    """Décrit une exception sans son message, qui peut contenir des données utilisateur."""
    tb = exc.__traceback__
    while tb and tb.tb_next:
        tb = tb.tb_next
    where = f"{tb.tb_frame.f_code.co_filename.rsplit('/app/', 1)[-1]}:{tb.tb_lineno}" if tb else "?"
    return {"error_type": type(exc).__name__, "error_at": where}


log = structlog.get_logger("nexus")
