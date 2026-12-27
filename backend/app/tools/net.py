"""Accès réseau sortant sûr : aucune adresse interne ne peut être atteinte par un outil."""

import asyncio
import ipaddress
import socket
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx

from app.core.config import get_settings
from app.core.errors import NexusError

MAX_BYTES = 2_000_000


class BlockedAddress(NexusError):
    code = "adresse_interdite"


async def resolve_public(url: str) -> tuple[str, str]:
    """Renvoie (hôte, adresse IP publique) ou refuse. L'appelant doit se connecter à cette IP précise."""
    parts = urlsplit(url)
    host = parts.hostname
    if parts.scheme not in ("http", "https") or not host or parts.username or parts.password:
        raise BlockedAddress("Seules les adresses http(s) sans identifiants sont acceptées.")
    if parts.port not in (None, 80, 443):
        raise BlockedAddress("Ce port n'est pas autorisé.")
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise BlockedAddress("Nom de domaine introuvable.") from exc
    ips = {str(i[4][0]) for i in infos}
    for ip in ips:
        addr = ipaddress.ip_address(ip)
        mapped = getattr(addr, "ipv4_mapped", None)
        if not (mapped or addr).is_global or addr.is_multicast:
            raise BlockedAddress("Cette adresse mène à un réseau privé.")
    return host, sorted(ips, key=lambda i: ":" in i)[0]


async def safe_get(url: str, transport: httpx.AsyncBaseTransport | None = None) -> tuple[str, str, bytes]:
    """GET borné en taille, temps et redirections. Chaque saut est revérifié et épinglé sur l'IP contrôlée."""
    async with httpx.AsyncClient(timeout=20, trust_env=False, transport=transport) as client:
        for _ in range(5):
            host, ip = await resolve_public(url)
            p = urlsplit(url)
            netloc = f"[{ip}]" if ":" in ip else ip
            if p.port:
                netloc += f":{p.port}"
            pinned = urlunsplit((p.scheme, netloc, p.path or "/", p.query, ""))
            async with client.stream(
                "GET", pinned,
                headers={"Host": p.netloc, "User-Agent": "Mozilla/5.0 (compatible; assistant)"},
                extensions={"sni_hostname": host},
            ) as r:  # fmt: skip
                if r.is_redirect:
                    url = urljoin(url, r.headers["location"])
                    continue
                if r.status_code >= 400:
                    raise NexusError(f"La page a répondu {r.status_code}.", code="page_inaccessible")
                body = b""
                async for block in r.aiter_bytes():
                    body += block
                    if len(body) > MAX_BYTES:
                        break
                return url, r.headers.get("content-type", ""), body[:MAX_BYTES]
    raise NexusError("Trop de redirections.", code="page_inaccessible")


async def check_mcp_url(url: str) -> None:
    """Un serveur MCP privé doit être explicitement autorisé par l'administrateur."""
    p = urlsplit(url)
    allowed = {h.strip().lower() for h in get_settings().mcp_allowed_private_hosts.split(",") if h.strip()}
    if p.scheme in ("http", "https") and p.netloc.lower() in allowed:
        return
    if p.scheme != "https":
        raise BlockedAddress("Un serveur MCP public doit utiliser https.")
    await resolve_public(url)
