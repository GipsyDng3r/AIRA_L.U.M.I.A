import asyncio
from decimal import Decimal

from sqlalchemy import func, select

from app.database.session import session_maker
from app.models import BudgetAlert, UsageRecord
from tests.conftest import event
from tests.upstream import Reply


async def spend(user_id, amount, **kw):
    async with session_maker()() as db:
        db.add(UsageRecord(user_id=user_id, provider="openrouter", model="openrouter:x", status="confirmed",
                           estimated_cost=Decimal(0), confirmed_cost=Decimal(str(amount)), **kw))  # fmt: skip
        await db.commit()


async def budget(client, **values):
    r = await client.put("/api/v1/budget", json=values)
    assert r.status_code == 200, r.text


async def test_block_at_100_percent(local_registry, alice, upstream):
    await budget(alice, monthly_usd=1, on_limit="block")
    await spend(alice.user_id, 1)
    c = await alice.conversation()
    error = event(await alice.say(c["id"], "Bonjour"), "error")
    assert error["code"] == "budget_atteint" and "mensuel" in error["message"] and not upstream.chats


async def test_confirm_policy_then_confirmed(registry, alice, upstream):
    await budget(alice, daily_usd=1, on_limit="confirm")
    await spend(alice.user_id, 1)
    c = await alice.conversation()
    assert event(await alice.say(c["id"], "Bonjour"), "error")["code"] == "confirmation_budget"
    assert not upstream.chats
    done = event(await alice.say(c["id"], "Bonjour", retry=True, confirm_over_budget=True), "done")
    assert done
    messages = (await alice.get(f"/api/v1/conversations/{c['id']}")).json()["messages"]
    assert [m["role"] for m in messages] == ["user", "assistant"]


async def test_local_only_policy(local_registry, alice, upstream):
    await budget(alice, monthly_usd=1, on_limit="local_only")
    await spend(alice.user_id, 2)
    c = await alice.conversation()
    assert event(await alice.say(c["id"], "Bonjour"), "done")["meta"]["routing"]["is_local"]
    assert {h for h, _ in upstream.chats} == {"127.0.0.1"}


async def test_downgrade_replaces_an_unaffordable_forced_model(registry, alice):
    await budget(alice, monthly_usd="0.0041", on_limit="downgrade")
    c = await alice.conversation(forced_model="openrouter:anthropic/claude-opus-9.1")
    routing = event(await alice.say(c["id"], "Bonjour"), "routing")
    assert routing["model"] != "openrouter:anthropic/claude-opus-9.1" and "Budget" in routing["reasons"][0]


async def test_conversation_budget_is_independent(registry, alice):
    a, b = await alice.conversation(budget_usd="0.001"), await alice.conversation()
    await spend(alice.user_id, "0.001", conversation_id=a["id"])
    assert event(await alice.say(a["id"], "Bonjour"), "error")["code"] == "budget_atteint"
    assert event(await alice.say(b["id"], "Bonjour"), "done")


async def test_output_is_capped_by_the_remaining_budget(registry, alice, upstream):
    await budget(alice, monthly_usd="0.0008")
    c = await alice.conversation(forced_model="openrouter:petit/leger")
    await alice.say(c["id"], "Bonjour")
    assert upstream.chats[-1][1]["max_tokens"] <= 2000


async def test_budget_isolated_between_users(registry, alice, bob):
    await budget(alice, monthly_usd=1)
    await spend(alice.user_id, 1)
    c = await bob.conversation()
    assert event(await bob.say(c["id"], "Bonjour"), "done")


async def test_alert_thresholds_fire_once(registry, alice, upstream):
    await budget(alice, monthly_usd=1)
    c = await alice.conversation()
    for cost, expected in ((0.5, {50}), (0.3, {50, 75}), (0.01, {50, 75})):
        upstream.queue(Reply(cost=cost))
        await alice.say(c["id"], "Bonjour")
        assert {a["threshold"] for a in (await alice.get("/api/v1/alerts")).json()} == expected
    alert = (await alice.get("/api/v1/alerts")).json()[0]
    assert (await alice.post(f"/api/v1/alerts/{alert['id']}/ack")).status_code == 204
    assert len((await alice.get("/api/v1/alerts")).json()) == 1
    async with session_maker()() as db:
        assert (await db.execute(select(func.count()).select_from(BudgetAlert))).scalar_one() == 2


async def test_concurrent_calls_cannot_jointly_overspend(registry, alice, upstream):
    """Chaque appel tient dans le budget, mais pas tous : la réservation doit en refuser."""
    await budget(alice, monthly_usd="0.012")
    ids = [(await alice.conversation(forced_model="openrouter:anthropic/claude-opus-9.1"))["id"] for _ in range(4)]
    upstream.default = Reply(cost=0.0115)
    results = await asyncio.gather(*(alice.say(i, "Bonjour") for i in ids))
    assert sum(event(r, "done") is not None for r in results) == 1
    assert (await alice.get("/api/v1/budget")).json()["state"]["scopes"][0]["percent"] <= 100


async def test_failed_call_costs_nothing(registry, alice, upstream):
    upstream.default = Reply(status=503)
    c = await alice.conversation()
    await alice.say(c["id"], "Bonjour")
    assert (await alice.get("/api/v1/usage")).json()["total"]["cost_usd"] == 0


async def test_usage_summary_separates_confirmed_and_estimated(registry, alice, upstream):
    c = await alice.conversation(forced_model="openrouter:moyen/polyvalent")
    upstream.queue(Reply(cost=0.02), Reply(cost=None, tokens=(1000, 100)))
    await alice.say(c["id"], "Un")
    await alice.say(c["id"], "Deux")
    u = (await alice.get("/api/v1/usage", params={"days": 7})).json()
    assert abs(u["total"]["confirmed_usd"] - 0.02) < 1e-9 and abs(u["total"]["estimated_usd"] - 0.003) < 1e-9
    assert len(u["series"]) == 7 and u["series"][-1]["cost_usd"] > 0 and u["by_agent"][0]["key"] == "assistant"
    assert u["month"]["forecast_usd"] >= u["month"]["spent_usd"]


async def test_stale_reservation_becomes_estimate(alice):
    from datetime import timedelta

    from app.billing.service import release_stale_reservations

    async with session_maker()() as db:
        db.add(UsageRecord(user_id=alice.user_id, provider="p", model="p:m", status="reserved", estimated_cost=Decimal(1)))
        await db.commit()
        assert await release_stale_reservations(db) == 0
        assert await release_stale_reservations(db, timedelta(seconds=-1)) == 1


async def test_router_preview_makes_no_model_call(registry, alice, upstream):
    r = await alice.post("/api/v1/router/preview", json={"prompt": "Bonjour", "strategy": "quality"})
    assert r.json()["model"] and not upstream.chats
