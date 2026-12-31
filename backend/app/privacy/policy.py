"""Règles des trois modes de confidentialité, réunies en un seul endroit."""

import ipaddress
import re
import socket
from dataclasses import dataclass
from decimal import Decimal
from enum import StrEnum
from typing import Any
from urllib.parse import urlsplit

from app.core.config import get_settings
from app.core.errors import PrivacyViolation
from app.providers.base import ModelInfo


class PrivacyMode(StrEnum):
    MEMORY = "memory"
    INCOGNITO = "incognito"
    LOCAL = "local"


@dataclass(frozen=True, slots=True)
class Rules:
    persist: bool  # écrire le contenu en base
    use_memory: bool
    create_memory: bool
    external_models: bool
    external_tools: bool
    observability: bool  # métadonnées vers Langfuse
    no_retention: bool  # demander au fournisseur de ne rien conserver


RULES = {
    PrivacyMode.MEMORY: Rules(True, True, True, True, True, True, False),
    PrivacyMode.INCOGNITO: Rules(False, False, False, True, False, False, True),
    PrivacyMode.LOCAL: Rules(True, True, True, False, False, False, False),
}


def rules(mode: str) -> Rules:
    return RULES[PrivacyMode(mode)]


# Fournisseurs vérifiés pour les données du PC : accord de traitement, traitement en Europe, entraînement désactivable.
# Détail et sources : docs/PRIVACY.md. Un fournisseur incertain n'y entre pas.
EUROPEAN = frozenset({"mistral"})
EUROPE_SURCHARGE = Decimal("1.1")


def pc_ready(m: ModelInfo) -> bool:
    """Peut recevoir des données du PC sans demander l'accord de l'utilisateur."""
    return m.is_local or (m.provider in EUROPEAN and "europe" in m.capabilities)


def enforce_pc(m: ModelInfo, confirmed: str, agreed: frozenset[str]) -> None:
    """Dernier contrôle avant l'envoi. `confirmed` : fournisseur dont l'utilisateur a réglé le compte ; `agreed` : ceux
    qu'il a acceptés pour cette conversation."""
    if m.provider in agreed or (pc_ready(m) and (m.is_local or m.provider == confirmed)):
        return
    raise PrivacyViolation("Les données de ton PC ne partent pas vers ce fournisseur sans ton accord.")


# Mails et agenda sont déjà chez Google : ils ne vont qu'à Gemini, en direct, sans intermédiaire ni repli.
MAIL_PROVIDER = "gemini"
MAIL_REFUSED = "Le contenu de tes mails et de ton agenda ne va qu'à Gemini, directement chez Google."


def enforce_mail(m: ModelInfo) -> None:
    """Dernier contrôle avant l'envoi. OpenRouter ne convient pas, même pour un modèle Gemini."""
    if m.provider != MAIL_PROVIDER:
        raise PrivacyViolation(MAIL_REFUSED)


HOME_NOTE = "(Demande sur la maison traitée. Le détail reste sur le serveur.)"


def without_home(content: str, meta: dict[str, Any]) -> str:
    """Texte d'une réponse sans l'état de la maison, avant de le confier à un modèle."""
    for said in meta.get("home") or []:
        content = content.replace(said, HOME_NOTE)
    return re.sub(rf"{re.escape(HOME_NOTE)}(\s*{re.escape(HOME_NOTE)})+", HOME_NOTE, content)


def ollama_is_private() -> bool:
    """Un Ollama exposé sur une adresse publique ne peut pas être présenté comme « local »."""
    url = get_settings().ollama_base_url
    if not url:
        return True  # par le compagnon Windows, qui ne joint que le PC lui-même
    host = urlsplit(url).hostname
    if not host:
        return False
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(host, None)}
    except OSError:
        return False
    return bool(addresses) and all(ipaddress.ip_address(a).is_private for a in addresses)


def enforce(mode: str, model: ModelInfo) -> None:
    """Dernier contrôle avant l'envoi, indépendant du routeur."""
    if rules(mode).external_models:
        return
    if not model.is_local or model.provider != "ollama":
        raise PrivacyViolation("Le mode 100 % local interdit tout appel à un fournisseur externe.")
    if not ollama_is_private():
        raise PrivacyViolation("L'adresse Ollama configurée n'est pas privée : le mode local est refusé.")
