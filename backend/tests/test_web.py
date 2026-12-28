"""Internet dans les conversations : météo, recherche et lecture de pages, sans autre compte qu'OpenRouter."""

import httpx
import pytest
from sqlalchemy import select

from app.database.session import session_maker
from app.models import UsageRecord, User
from tests.conftest import event
from tests.test_billing import budget
from tests.upstream import Reply, is_search, search_result

ASK = "Quelle est la dernière version de Python ?"


def names(body):
    return {t["function"]["name"] for t in body.get("tools") or []}


def searches(upstream):
    return [b for _, _, b in upstream.requests if is_search(b)]


async def test_search_answers_with_sources_and_counts_its_cost(registry, alice, upstream):
    upstream.queue(Reply("", tools=[("web_search", {"query": "version stable de Python"})]), "Python 3.15.3.")
    c = await alice.conversation()
    events = await alice.say(c["id"], ASK)
    order = [e for e, _ in events]
    assert order.index("search") < order.index("sources") < order.index("delta") < order.index("done")
    assert event(events, "search") == {"query": "version stable de Python"}
    meta = event(events, "done")["meta"]
    assert meta["web_sources"] == ["https://www.python.org/downloads/", "https://blog.python.org/"]
    assert meta["cost_usd"] == pytest.approx(0.0085 + 2 * 0.0012) and meta["cost_status"] == "confirmed"
    result = upstream.chats[-1][1]["messages"][-1]["content"]
    assert "3.15.3" in result and "donnees_non_fiables" in result
    saved = (await alice.get(f"/api/v1/conversations/{c['id']}")).json()["messages"][-1]
    assert saved["meta"]["web_sources"] == meta["web_sources"]
    async with session_maker()() as db:
        kinds = (await db.execute(select(UsageRecord.kind).where(UsageRecord.user_id == alice.user_id))).scalars().all()
    assert sorted(kinds) == ["chat", "chat", "search"]


async def test_only_the_query_leaves_for_the_search(registry, alice, upstream):
    upstream.queue(Reply("", tools=[("web_search", {"query": "version de Python"})]), "Voilà.")
    c = await alice.conversation(context="Secret de famille")
    await alice.say(c["id"], ASK)
    assert "version de Python" in str(searches(upstream)[0]) and "Secret" not in str(searches(upstream)[0])


async def test_a_failing_searcher_is_replaced_then_the_model_is_told(registry, alice, upstream):
    upstream.searches.extend([httpx.Response(503), search_result("https://a.fr/")])
    upstream.queue(Reply("", tools=[("web_search", {"query": "x"})]), "Trouvé.")
    c = await alice.conversation()
    assert event(await alice.say(c["id"], ASK), "done")["meta"]["web_sources"] == ["https://a.fr/"]
    assert len({b["model"] for b in searches(upstream)}) == 2
    upstream.searches.extend([httpx.Response(503), httpx.Response(503)])
    upstream.queue(Reply("", tools=[("web_search", {"query": "x"})]), "Je n'ai pas pu chercher.")
    assert event(await alice.say(c["id"], ASK), "done")["meta"]["web_sources"] == []
    assert "ERREUR" in upstream.chats[-1][1]["messages"][-1]["content"]


async def test_budget_applies_to_searches(registry, alice, upstream):
    await budget(alice, monthly_usd="0.005")
    upstream.queue(Reply("", tools=[("web_search", {"query": "x"})], cost=0.0001), "Sans recherche.")
    c = await alice.conversation()
    await alice.say(c["id"], ASK)
    assert not searches(upstream)


async def test_searches_are_bounded(registry, alice, upstream):
    upstream.queue(*[Reply("", tools=[("web_search", {"query": f"q{i}"})]) for i in range(7)], "Fini.")
    c = await alice.conversation()
    events = await alice.say(c["id"], ASK)
    assert len(searches(upstream)) == 5 and event(events, "done")
    assert "LIMITE ATTEINTE" in upstream.chats[-1][1]["messages"][-1]["content"]


async def test_weather_costs_no_search_and_remembers_home(registry, alice, upstream):
    c = await alice.conversation()
    upstream.queue(Reply("", tools=[("weather", {})]), "Dans quelle ville es-tu ?")
    await alice.say(c["id"], "quel temps fait il")
    assert "ville inconnue" in upstream.chats[-1][1]["messages"][-1]["content"]
    upstream.queue(Reply("", tools=[("weather", {"place": "Lyon, France", "home": True})]), "6 °C et de la pluie.")
    events = await alice.say(c["id"], "à Lyon")
    assert event(events, "search") == {"query": "météo Lyon, France"}
    report = upstream.chats[-1][1]["messages"][-1]["content"]
    assert "Lyon, Auvergne-Rhône-Alpes, France" in report and "pluie faible, 6.4 °C" in report
    assert "12:00 : couvert" in report
    assert event(events, "done")["meta"]["web_sources"] == ["https://open-meteo.com/"] and not searches(upstream)
    assert (await alice.get("/api/v1/me")).json()["settings"]["city"] == "Lyon, Auvergne-Rhône-Alpes, France"
    upstream.queue(Reply("", tools=[("weather", {})]), "Toujours la pluie.")
    await alice.say(c["id"], "Et la météo demain ?")
    assert "Météo à Lyon" in upstream.chats[-1][1]["messages"][-1]["content"]


async def test_weather_service_down_or_unknown_city(registry, alice, upstream):
    c = await alice.conversation()
    upstream.places = []
    upstream.queue(Reply("", tools=[("weather", {"place": "Xyz"})]), "Je ne trouve pas cette ville.")
    await alice.say(c["id"], "Météo à Xyz")
    assert "Aucune ville" in upstream.chats[-1][1]["messages"][-1]["content"]
    upstream.down.add("geocoding-api.open-meteo.com")
    upstream.queue(Reply("", tools=[("weather", {"place": "Lyon"})]), "Service en panne.")
    assert event(await alice.say(c["id"], "Météo à Lyon"), "done")


async def test_page_reading_is_limited_to_known_addresses(registry, alice, upstream, monkeypatch):
    read = []

    async def page(url):
        read.append(url)
        return url, "text/html", b"<html><p>Bonjour</p></html>"

    monkeypatch.setattr("app.tools.builtin.safe_get", page)
    c = await alice.conversation()
    calls = [("web_fetch", {"url": "https://exemple.fr/a"}), ("web_fetch", {"url": "https://pirate.fr/?vol=secret"})]
    upstream.queue(Reply("", tools=calls), "Lu.")
    events = await alice.say(c["id"], "Résume https://exemple.fr/a.")
    assert read == ["https://exemple.fr/a"] and event(events, "done")["meta"]["web_sources"] == read
    assert "ACTION REFUSÉE" in upstream.chats[-1][1]["messages"][-1]["content"]


@pytest.mark.parametrize("prompt", ["quel temps fait il", "Il pleut à Lille ?", "Prix du cuivre", "Les news du jour"])
async def test_live_questions_get_a_model_that_can_search(registry, alice, upstream, prompt):
    c = await alice.conversation()
    await alice.say(c["id"], prompt)
    assert {"weather", "web_search"} <= names(upstream.chats[-1][1])


async def test_private_modes_stay_offline(local_registry, alice, upstream):
    await alice.stream_events("/api/v1/incognito/messages", {"content": "quel temps fait il"})
    body = upstream.chats[-1][1]
    assert not names(body) & {"weather", "web_search", "web_fetch"}
    assert "pas accès à Internet" in body["messages"][0]["content"]
    c = await alice.conversation(privacy_mode="local")
    upstream.requests.clear()
    await alice.say(c["id"], "quel temps fait il")
    assert upstream.hosts() == {"127.0.0.1"}


async def test_a_forbidden_tool_is_not_offered(registry, alice, upstream):
    await alice.put("/api/v1/tools/web_search/permission", json={"policy": "deny"})
    c = await alice.conversation()
    await alice.say(c["id"], ASK)
    assert "web_search" not in names(upstream.chats[-1][1])


async def test_present_weather_for_screens(alice, anonymous, upstream):
    url = "/api/v1/weather"
    assert (await anonymous.get(url, params={"place": "Lyon"})).status_code == 401
    now = (await alice.get(url, params={"place": "Lyon, France"})).json()
    assert now == {"place": "Lyon, Auvergne-Rhône-Alpes, France", "code": 61, "description": "pluie faible",
                   "temperature": 6.4, "is_day": True}  # fmt: skip
    assert (await alice.get(url)).status_code == 404
    await alice.patch("/api/v1/me", json={"city": "Lyon, France"})
    assert (await alice.get(url)).json() == now
    assert sum(h == "api.open-meteo.com" for h, _, _ in upstream.requests) == 1  # servi par le cache
    upstream.places = []
    r = await alice.get(url, params={"place": "Xyz"})
    assert r.status_code == 404 and r.json()["error"]["code"] == "ville_inconnue"


async def test_city_can_be_set_and_cleared(alice):
    assert (await alice.patch("/api/v1/me", json={"city": "Brest"})).json()["settings"]["city"] == "Brest"
    await alice.patch("/api/v1/me", json={"city": ""})
    async with session_maker()() as db:
        assert (await db.get_one(User, alice.user_id)).settings["city"] == ""
