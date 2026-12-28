"""Adresses des fournisseurs gardées en mémoire et sur disque.

Le DNS d'une petite installation peut échouer ou répondre après 40 s, surtout au démarrage. Une adresse déjà connue sert
tout de suite, et sa vérification se fait en arrière-plan. Une adresse périmée ne présente pas de risque : seul HTTPS est
concerné, et le certificat est toujours vérifié avec le nom d'origine.
"""

import asyncio
import ipaddress
import json
import os
import socket
import time
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import httpcore

from app.core.background import spawn
from app.core.config import get_settings
from app.core.logging import log

FRESH = 300.0  # au-delà, l'adresse sert encore mais elle est revérifiée
KEEP = 30 * 86_400.0
ATTEMPT = 2.5  # par adresse, tant qu'il en reste une autre à essayer
MAX_ADDRESSES = 4


class Names:
    def __init__(self, path: Path):
        self.path = path
        self.known: dict[str, tuple[float, list[str]]] = self._read()
        self.pending: dict[str, asyncio.Task[list[str]]] = {}

    def _read(self) -> dict[str, tuple[float, list[str]]]:
        try:
            raw = json.loads(self.path.read_text())
            return {h: (float(at), [str(ipaddress.ip_address(ip)) for ip in ips]) for h, (at, ips) in raw.items() if ips}
        except (OSError, ValueError, TypeError, AttributeError):
            return {}

    def _save(self, host: str, ips: list[str]) -> None:
        self.known[host] = (time.time(), ips)
        # L'API et le worker partagent ce fichier : garder ce que l'autre a trouvé.
        for other, entry in self._read().items():
            if other not in self.known or entry[0] > self.known[other][0]:
                self.known[other] = entry
        partial = self.path.with_suffix(f".{os.getpid()}.partial")
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            partial.write_text(json.dumps(self.known))
            partial.replace(self.path)
        except OSError:
            log.warning("adresses_non_enregistrees")

    async def _resolve(self, host: str) -> list[str]:
        try:
            infos = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            ips = list(dict.fromkeys(str(i[4][0]) for i in infos))
            # Beaucoup de réseaux domestiques annoncent IPv6 sans l'acheminer : IPv4 d'abord, sans écarter IPv6.
            v4, v6 = [i for i in ips if ":" not in i], [i for i in ips if ":" in i]
            ips = v4[: MAX_ADDRESSES - 1] + v6[: MAX_ADDRESSES - min(len(v4), MAX_ADDRESSES - 1)]
            self._save(host, ips)
            return ips
        except OSError:
            return []
        finally:
            self.pending.pop(host, None)

    def refresh(self, host: str) -> asyncio.Task[list[str]]:
        """Une seule recherche à la fois par nom. Elle se termine même si la connexion qui l'attendait a renoncé."""
        if host not in self.pending:
            self.pending[host] = spawn(self._resolve(host))
        return self.pending[host]

    def cached(self, host: str) -> list[str]:
        at, ips = self.known.get(host, (0.0, []))
        age = time.time() - at
        if age > FRESH:
            self.refresh(host)
        return ips if age < KEEP else []

    def prefer(self, host: str, ip: str) -> None:
        at, ips = self.known.get(host, (0.0, []))
        if ip in ips:
            self.known[host] = (at, [ip, *(x for x in ips if x != ip)])


class CachedBackend(httpcore.AsyncNetworkBackend):
    def __init__(self, names: Names, inner: httpcore.AsyncNetworkBackend | None = None):
        self.names, self.inner = names, inner or httpcore.AnyIOBackend()

    async def connect_tcp(
        self, host: str, port: int, timeout: float | None = None, local_address: str | None = None,
        socket_options: Iterable[Any] | None = None,
    ) -> httpcore.AsyncNetworkStream:  # fmt: skip
        if port != 443 or _is_address(host):
            return await self.inner.connect_tcp(host, port, timeout, local_address, socket_options)
        deadline = time.monotonic() + (timeout or 60)
        tried: set[str] = set()
        failure: Exception = httpcore.ConnectError("nom introuvable")
        for fresh in (False, True):
            if fresh:
                left = deadline - time.monotonic()
                done, _ = await asyncio.wait({self.names.refresh(host)}, timeout=max(left, 0.01))
                if not done:
                    raise httpcore.ConnectTimeout("résolution du nom trop longue")
                ips = done.pop().result()
            else:
                ips = self.names.cached(host)
            ips = [ip for ip in ips if ip not in tried]
            for i, ip in enumerate(ips):
                tried.add(ip)
                left = deadline - time.monotonic()
                if left <= 0:
                    raise httpcore.ConnectTimeout("délai de connexion dépassé")
                try:
                    limit = left if fresh and i == len(ips) - 1 else min(left, ATTEMPT)
                    stream = await self.inner.connect_tcp(ip, port, limit, local_address, socket_options)
                except (httpcore.ConnectError, httpcore.ConnectTimeout) as exc:
                    failure = exc
                    continue
                self.names.prefer(host, ip)
                return stream
        raise failure

    async def connect_unix_socket(self, *args: Any, **kwargs: Any) -> httpcore.AsyncNetworkStream:
        return await self.inner.connect_unix_socket(*args, **kwargs)

    async def sleep(self, seconds: float) -> None:
        await self.inner.sleep(seconds)


def _is_address(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


def backend() -> CachedBackend:
    return CachedBackend(Names(get_settings().data_dir / "adresses.json"))
