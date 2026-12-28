import asyncio
import json
import socket
import time

import httpcore
import httpx
import pytest

from app.providers import names, registry

HOST = "api.exemple.fr"


class Network(httpcore.AsyncNetworkBackend):
    def __init__(self, dead=()):
        self.dead, self.tried = set(dead), []

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        self.tried.append(host)
        if host in self.dead:
            raise httpcore.ConnectError("mort")
        return httpcore.AsyncMockStream([])


@pytest.fixture
def dns(monkeypatch):
    """Réponses du DNS : une liste d'adresses, ou une panne, après un délai."""
    state = {"ips": ["192.0.2.1"], "delay": 0.0, "calls": 0}

    async def getaddrinfo(self, host, port, **_):
        state["calls"] += 1
        await asyncio.sleep(state["delay"])
        if state["ips"] is None:
            raise socket.gaierror("panne")
        return [(0, 0, 0, "", (ip, port)) for ip in state["ips"]]

    monkeypatch.setattr(asyncio.BaseEventLoop, "getaddrinfo", getaddrinfo)
    return state


def known(path, age=0.0, ips=("192.0.2.1",)):
    path.write_text(json.dumps({HOST: [time.time() - age, list(ips)]}))


async def test_a_dns_failure_does_not_stop_a_known_provider(dns, tmp_path):
    path = tmp_path / "adresses.json"
    known(path, age=3 * 86_400)
    dns.update(ips=None, delay=0.2)
    backend = names.CachedBackend(names.Names(path), network := Network())
    started = time.monotonic()
    await backend.connect_tcp(HOST, 443, 6)
    assert time.monotonic() - started < 0.15 and network.tried == ["192.0.2.1"]
    await asyncio.sleep(0.3)
    assert dns["calls"] == 1 and names.Names(path).known[HOST][1] == ["192.0.2.1"]  # l'échec n'efface rien


async def test_a_moved_provider_is_looked_up_again(dns, tmp_path):
    path = tmp_path / "adresses.json"
    known(path, ips=["192.0.2.9"])
    backend = names.CachedBackend(names.Names(path), network := Network(dead=["192.0.2.9"]))
    await backend.connect_tcp(HOST, 443, 6)
    assert network.tried == ["192.0.2.9", "192.0.2.1"] and names.Names(path).known[HOST][1] == ["192.0.2.1"]


async def test_a_slow_lookup_still_serves_the_next_attempt(dns, tmp_path):
    dns["delay"] = 0.3
    backend = names.CachedBackend(names.Names(tmp_path / "adresses.json"), network := Network())
    with pytest.raises(httpcore.ConnectTimeout):
        await backend.connect_tcp(HOST, 443, 0.05)
    await asyncio.sleep(0.4)
    await backend.connect_tcp(HOST, 443, 0.05)
    assert dns["calls"] == 1 and network.tried == ["192.0.2.1"]


async def test_ipv4_first_and_the_working_address_is_remembered(dns, tmp_path):
    dns["ips"] = ["2001:db8::1", "192.0.2.1", "192.0.2.2"]
    backend = names.CachedBackend(names.Names(tmp_path / "a.json"), network := Network(dead=["192.0.2.1"]))
    await backend.connect_tcp(HOST, 443, 6)
    await backend.connect_tcp(HOST, 443, 6)
    assert network.tried == ["192.0.2.1", "192.0.2.2", "192.0.2.2"]


async def test_unknown_host_and_local_servers(dns, tmp_path):
    dns["ips"] = None
    backend = names.CachedBackend(names.Names(tmp_path / "a.json"), network := Network())
    with pytest.raises(httpcore.ConnectError):
        await backend.connect_tcp(HOST, 443, 6)
    await backend.connect_tcp("ollama", 11434, 6)  # un serveur local garde la résolution normale
    assert network.tried == ["ollama"]


def test_a_damaged_file_is_ignored(tmp_path):
    for content in ("", "[]", '{"a": 1}', '{"a": [1, ["pas une adresse"]]}'):
        (tmp_path / "a.json").write_text(content)
        assert names.Names(tmp_path / "a.json").known == {}


async def test_the_client_checks_the_certificate_against_the_original_name(dns, monkeypatch):
    """Protège aussi d'un changement interne de httpx : le branchement doit rester effectif."""
    seen = {}

    class Stream(httpcore.AsyncMockStream):
        async def start_tls(self, ssl_context, server_hostname=None, timeout=None):
            seen.update(name=server_hostname, checked=ssl_context.check_hostname)
            return self

    for name in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(registry, "_client", None)
    client = registry.http_client()
    network = Network()
    answer = Stream([b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"])
    network.connect_tcp = lambda host, *_, **__: _connected(seen, host, answer)
    client._transport._pool._network_backend.inner = network
    assert (await client.get(f"https://{HOST}/")).status_code == httpx.codes.OK
    assert seen == {"ip": "192.0.2.1", "name": HOST, "checked": True}
    await client.aclose()


async def _connected(seen, host, stream):
    seen["ip"] = host
    return stream
