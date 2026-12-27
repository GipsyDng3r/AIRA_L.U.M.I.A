"""Règles des trois modes de confidentialité, réunies en un seul endroit."""

import ipaddress
import socket
from dataclasses import dataclass
from enum import StrEnum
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


def ollama_is_private() -> bool:
    """Un Ollama exposé sur une adresse publique ne peut pas être présenté comme « local »."""
    url = get_settings().ollama_base_url
    host = urlsplit(url).hostname if url else None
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
