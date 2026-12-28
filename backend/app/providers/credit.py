"""Fournisseurs sans crédit, écartés un moment du choix automatique plutôt que réessayés à chaque message.

Gardé dans un fichier, commun à l'API et au worker : sans lui, la première question après chaque redémarrage attendrait
un refus déjà connu. Seuls des noms de fournisseurs y figurent.
"""

import json
import os
import time
from pathlib import Path

from app.core.config import get_settings
from app.core.logging import log

FIRST, LONGEST = 3 * 3600, 24 * 3600  # l'attente double à chaque nouveau refus


def _path() -> Path:
    return get_settings().data_dir / "credits.json"


def _read() -> dict[str, tuple[float, int]]:
    try:
        return {str(p): (float(until), int(strikes)) for p, (until, strikes) in json.loads(_path().read_text()).items()}
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


def _write(known: dict[str, tuple[float, int]]) -> None:
    path = _path()
    partial = path.with_suffix(f".{os.getpid()}.partial")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        partial.write_text(json.dumps(known))
        partial.replace(path)
    except OSError:
        log.warning("credits_non_enregistres")


def refused(provider: str) -> None:
    known = _read()
    strikes = known.get(provider, (0.0, 0))[1]
    known[provider] = (time.time() + min(FIRST * 2 ** min(strikes, 10), LONGEST), strikes + 1)
    _write(known)


def accepted(provider: str) -> None:
    known = _read()
    if known.pop(provider, None):
        _write(known)


def empty() -> set[str]:
    # La borne haute protège d'une horloge revenue en arrière après l'enregistrement.
    now = time.time()
    return {p for p, (until, _) in _read().items() if now < until <= now + LONGEST}


def forget() -> None:
    """Clé changée ou actualisation demandée : tout est réessayé tout de suite."""
    _path().unlink(missing_ok=True)
