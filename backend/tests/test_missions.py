import asyncio
import json
import uuid

import pytest
from sqlalchemy import select, text

from app.agents import graph
from app.agents.runner import claim, run_mission
from app.database.session import session_maker
from app.models import Approval, Mission, MissionEvent, UsageRecord
from app.worker import handle
from tests.conftest import event, wait_until
from tests.upstream import Reply

OK = json.dumps({"conforme": True, "problemes": []})


def plan(*tasks):
    return json.dumps({"taches": [
        {"id": str(i), "titre": f"T{i}", "description": f"Faire {i}", "agent": a, "depend_de": d, "critere": "fait"}
        for i, (a, d) in enumerate(tasks, 1)]})  # fmt: skip


async def start(client, **values):
    body = {"objective": "Analyser les ventes du trimestre", "require_plan_approval": False, **values}
    r = await client.post("/api/v1/missions", json=body)
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def run(mission_id, poll=0.05):
    claimed = await claim(uuid.UUID(mission_id))
    return await run_mission(claimed, poll) if claimed else None


async def detail(client, mission_id):
    return (await client.get(f"/api/v1/missions/{mission_id}")).json()


async def kinds(mission_id):
    async with session_maker()() as db:
        q = select(MissionEvent.kind).where(MissionEvent.mission_id == uuid.UUID(mission_id)).order_by(MissionEvent.id)
        return list((await db.execute(q)).scalars())


@pytest.fixture
def workspace(settings, tmp_path):
    settings(data_dir=tmp_path)
    return tmp_path / "workspaces"


async def test_full_mission_with_tools_dependencies_and_report(registry, alice, upstream, workspace):
    upstream.queue(
        plan(("analyste", []), ("developpeur", ["1"])),
        Reply("", tools=[("calculator", {"expression": "6*7"})]), "Le total est 42.", OK,
        Reply("", tools=[("workspace_write", {"path": "rapport.md", "content": "42"})]), "Fichier écrit.", OK,
        "# Rapport\nTotal : 42.",
    )  # fmt: skip
    mid = await start(alice)
    assert await run(mid) == "completed"
    m = await detail(alice, mid)
    assert m["report"].startswith("# Rapport") and "T1" in m["report"] and "terminée et vérifiée" in m["report"]
    assert [t["status"] for t in m["plan"]] == ["done", "done"] and m["files"] == [{"path": "rapport.md", "size": 2}]
    assert m["model_calls"] == 8 and m["estimated_cost"] > 0 and m["spent_usd"] == pytest.approx(8 * 0.0012)
    # Le résultat de la tâche 1 est bien transmis à la tâche 2, et le résultat de l'outil au modèle.
    chats = [json.dumps(b, ensure_ascii=False) for _, b in upstream.chats]
    assert "Le total est 42." in chats[4] and '"role": "tool"' in chats[2] and "42" in chats[2]
    order = await kinds(mid)
    assert order[0] == "debut" and order[-1] == "etat" and {"plan", "tache", "outil", "verification"} <= set(order)
    async with session_maker()() as db:
        agents = set((await db.execute(select(UsageRecord.agent))).scalars())
        assert agents == {"planificateur", "analyste", "developpeur", "verificateur", "orchestrateur"}
        left = await db.execute(text("SELECT count(*) FROM checkpoints WHERE thread_id = :t"), {"t": mid})
        assert left.scalar_one() == 0  # les points de reprise sont effacés à la fin
    r = await alice.get(f"/api/v1/missions/{mid}/files/rapport.md")
    assert r.content == b"42" and "attachment" in r.headers["content-disposition"]
    assert (await alice.get(f"/api/v1/missions/{mid}/files/..%2F..%2Fx")).status_code in (400, 404)


async def test_plan_approval_flow(registry, alice, upstream, workspace):
    upstream.queue(plan(("analyste", [])))
    mid = await start(alice, require_plan_approval=True)
    assert await run(mid) == "awaiting_plan"
    assert await run(mid) is None  # rien n'avance sans accord
    pending = (await alice.get("/api/v1/approvals")).json()
    assert pending[0]["kind"] == "plan"
    upstream.queue("Résultat", OK, "Rapport")
    assert (await alice.post(f"/api/v1/approvals/{pending[0]['id']}", json={"approve": True})).status_code == 200
    assert (await alice.post(f"/api/v1/approvals/{pending[0]['id']}", json={"approve": True})).status_code == 409
    assert await run(mid) == "completed"
    assert len(upstream.chats) == 4  # le plan n'a pas été recalculé à la reprise


async def test_plan_refusal_stops_the_mission(registry, alice, upstream, workspace):
    upstream.queue(plan(("analyste", [])))
    mid = await start(alice, require_plan_approval=True)
    await run(mid)
    a = (await alice.get("/api/v1/approvals")).json()[0]
    await alice.post(f"/api/v1/approvals/{a['id']}", json={"approve": False, "note": "Trop large"})
    assert await run(mid) == "failed"
    assert "Trop large" in (await detail(alice, mid))["error"]


async def sensitive(alice, upstream):
    write = ("workspace_write", {"path": "a.txt", "content": "x"})
    upstream.queue(
        plan(("developpeur", [])), Reply("", tools=[write, ("workspace_delete", {"path": "a.txt"})])
    )
    mid = await start(alice)
    assert await run(mid) == "awaiting_approval"
    a = (await alice.get("/api/v1/approvals")).json()[0]
    assert a["tool"] == "workspace_delete" and a["risk"] == "high" and a["args"] == {"path": "a.txt"}
    return mid, a


async def test_sensitive_action_waits_then_runs_once(registry, alice, upstream, workspace):
    mid, a = await sensitive(alice, upstream)
    assert (workspace / mid / "a.txt").exists()
    upstream.queue("Supprimé.", OK, "Rapport")
    await alice.post(f"/api/v1/approvals/{a['id']}", json={"approve": True})
    assert await run(mid) == "completed" and not (workspace / mid / "a.txt").exists()
    async with session_maker()() as db:
        assert (await db.execute(select(Approval.status))).scalar_one() == "consumed"


async def test_denied_action_is_not_executed_and_the_agent_is_told(registry, alice, upstream, workspace):
    mid, a = await sensitive(alice, upstream)
    upstream.queue("Je n'ai pas supprimé.", OK, "Rapport")
    await alice.post(f"/api/v1/approvals/{a['id']}", json={"approve": False, "note": "Garde-le"})
    assert await run(mid) == "completed" and (workspace / mid / "a.txt").exists()
    assert "Garde-le" in json.dumps(upstream.chats[2][1], ensure_ascii=False)


async def test_only_the_owner_can_decide_or_see(registry, alice, bob, upstream, workspace):
    mid, a = await sensitive(alice, upstream)
    assert (await bob.post(f"/api/v1/approvals/{a['id']}", json={"approve": True})).status_code == 404
    assert (await bob.get("/api/v1/approvals")).json() == [] == (await bob.get("/api/v1/missions")).json()
    for path in ("", "/events", "/files/a.txt"):
        assert (await bob.get(f"/api/v1/missions/{mid}{path}")).status_code == 404
    for action in ("pause", "resume", "cancel"):
        assert (await bob.post(f"/api/v1/missions/{mid}/{action}")).status_code == 404


async def test_decision_arriving_before_the_worker_stops_is_not_lost(registry, alice, upstream, workspace, monkeypatch):
    from app.agents import runner

    original = runner._finish

    async def slow_finish(rt, status, values):
        if status == "awaiting_plan":
            a = (await alice.get("/api/v1/approvals")).json()[0]
            await alice.post(f"/api/v1/approvals/{a['id']}", json={"approve": True})
        await original(rt, status, values)

    monkeypatch.setattr(runner, "_finish", slow_finish)
    upstream.queue(plan(("analyste", [])), "R", OK, "Rapport")
    mid = await start(alice, require_plan_approval=True)
    await run(mid)
    assert (await detail(alice, mid))["status"] == "queued"
    assert await run(mid) == "completed"


async def test_verifier_requests_a_correction(registry, alice, upstream, workspace):
    refusal = json.dumps({"conforme": False, "problemes": ["Il manque la date"]})
    upstream.queue(plan(("analyste", [])), "Brouillon", refusal, "Version datée", OK, "Rapport")
    mid = await start(alice)
    assert await run(mid) == "completed"
    assert "Il manque la date" in json.dumps(upstream.chats[3][1], ensure_ascii=False)


async def test_corrections_are_bounded_and_reported(registry, alice, upstream, workspace):
    refusal = json.dumps({"conforme": False, "problemes": ["Faux"]})
    upstream.queue(plan(("analyste", [])), "A", refusal, "B", refusal, "Rapport optimiste")
    limits = {"max_corrections": 1}
    mid = await start(alice, limits=limits)
    assert await run(mid) == "completed"
    m = await detail(alice, mid)
    assert m["plan"][0]["status"] == "non_compliant" and "non conforme malgré les corrections" in m["report"]


async def test_unreadable_verdict_is_not_reported_as_verified(registry, alice, upstream, workspace):
    upstream.queue(plan(("analyste", [])), "A", "{ illisible", "Rapport")
    mid = await start(alice)
    await run(mid)
    assert "terminée, non vérifiée" in (await detail(alice, mid))["report"]


async def test_verifier_is_told_about_unseen_sources(registry, alice, upstream, workspace):
    upstream.queue(plan(("recherche", [])), "Selon https://invente.example/page tout va bien.", OK, "Rapport")
    await run(await start(alice))
    assert "https://invente.example/page" in upstream.chats[2][1]["messages"][1]["content"].split("Résultat à")[0]


async def test_forbidden_tool_is_refused(registry, alice, upstream, workspace):
    call = Reply("", tools=[("email_send", {"to": "a@b.fr", "subject": "x", "body": "y"})])
    upstream.queue(plan(("analyste", [])), call, "Impossible.", OK, "Rapport")
    mid = await start(alice)
    assert await run(mid) == "completed" and "refus" in await kinds(mid)
    assert (await alice.get("/api/v1/approvals")).json() == []


async def test_loop_detection(registry, alice, upstream, workspace):
    same = [Reply("", tools=[("calculator", {"expression": "1+1"})]) for _ in range(5)]
    upstream.queue(plan(("analyste", [])), *same, "2", OK, "Rapport")
    mid = await start(alice)
    assert await run(mid) == "completed"
    k = await kinds(mid)
    assert k.count("outil") == graph.MAX_REPEATS and k.count("boucle") == 2


async def test_model_call_limit_fails_with_partial_report(registry, alice, upstream, workspace):
    upstream.queue(plan(("analyste", []), ("analyste", ["1"])), "Premier résultat", OK)
    mid = await start(alice, limits={"max_model_calls": 3})
    assert await run(mid) == "failed"
    m = await detail(alice, mid)
    assert "appels de modèles" in m["error"] and "Premier résultat" in m["report"] and "partiel" in m["report"]


async def test_timeout_and_step_limits(registry, alice, upstream, workspace):
    upstream.queue(plan(("analyste", [])))
    mid = await start(alice, limits={"max_steps": 3})
    upstream.default = Reply("", tools=[("workspace_list", {})])
    assert await run(mid) == "failed" and "étapes" in (await detail(alice, mid))["error"]
    mid = await start(alice, limits={"timeout_seconds": 60})
    async with session_maker()() as db:
        (await db.get_one(Mission, uuid.UUID(mid))).active_seconds = 61
        await db.commit()
    assert await run(mid) == "failed" and "Durée" in (await detail(alice, mid))["error"]


async def test_mission_budget_pauses_then_resumes_where_it_stopped(registry, alice, upstream, workspace):
    upstream.queue(Reply(plan(("analyste", [])), cost=0.02))
    mid = await start(alice, budget_usd="0.02")
    assert await run(mid) == "paused"
    m = await detail(alice, mid)
    assert "budget" in m["error"].lower() and m["plan"]
    assert (await alice.patch(f"/api/v1/missions/{mid}", json={"budget_usd": 1})).status_code == 200
    upstream.queue("R", OK, "Rapport")
    assert (await alice.post(f"/api/v1/missions/{mid}/resume")).status_code == 200
    assert await run(mid) == "completed" and len(upstream.chats) == 4


def block_after(upstream, monkeypatch, calls):
    """Laisse passer `calls` appels puis bloque, pour agir pendant qu'un appel est en cours."""
    import httpx

    entered, original = asyncio.Event(), upstream.handle

    async def handle(request):
        if request.url.path.endswith("completions") and len(upstream.chats) >= calls:
            entered.set()
            await asyncio.sleep(60)
        return original(request)

    monkeypatch.setattr("app.providers.registry._client", httpx.AsyncClient(transport=httpx.MockTransport(handle)))
    return entered


async def test_cancel_interrupts_a_running_call(registry, alice, upstream, workspace, monkeypatch):
    entered = block_after(upstream, monkeypatch, 1)
    upstream.queue(plan(("analyste", [])))
    mid = await start(alice)
    task = asyncio.create_task(run(mid))
    await asyncio.wait_for(entered.wait(), 10)
    assert (await alice.post(f"/api/v1/missions/{mid}/cancel")).status_code == 200
    assert await asyncio.wait_for(task, 5) == "cancelled"
    assert (await alice.post(f"/api/v1/missions/{mid}/resume")).status_code == 409


async def test_pause_and_resume_keep_completed_work(registry, alice, upstream, workspace):
    upstream.queue(plan(("analyste", [])), "R", OK, "Rapport")
    mid = await start(alice)
    async with session_maker()() as db:
        (await db.get_one(Mission, uuid.UUID(mid))).control = "pause"
        await db.commit()
    assert await run(mid) == "paused" and len(upstream.chats) == 1
    await alice.post(f"/api/v1/missions/{mid}/resume")
    assert await run(mid) == "completed" and len(upstream.chats) == 4


async def test_worker_crash_recovers_from_last_checkpoint(registry, alice, upstream, workspace, monkeypatch):
    entered = block_after(upstream, monkeypatch, 2)
    upstream.queue(plan(("analyste", [])), "R", OK, "Rapport")
    mid = await start(alice)
    task = asyncio.create_task(run(mid))
    await asyncio.wait_for(entered.wait(), 10)
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    assert (await detail(alice, mid))["status"] in ("queued", "running")
    import httpx

    monkeypatch.setattr("app.providers.registry._client", httpx.AsyncClient(transport=httpx.MockTransport(upstream.handle)))
    async with session_maker()() as db:
        await db.execute(text("UPDATE missions SET lease_until = now() - interval '1 second'"))
        await db.commit()
    assert await run(mid) == "completed"
    prompts = [b["messages"][0]["content"] for _, b in upstream.chats]
    assert sum("agent planificateur" in p for p in prompts) == 1


async def test_two_workers_never_take_the_same_mission(registry, alice):
    mid = uuid.UUID(await start(alice))
    got = await asyncio.gather(*(claim(mid) for _ in range(6)))
    assert [g for g in got if g] == [mid]


async def test_local_mission_stays_local(local_registry, alice, upstream, workspace):
    upstream.queue(plan(("recherche", [])), "R", OK, "Rapport")
    mid = await start(alice, privacy_mode="local", strategy="quality")
    upstream.requests.clear()
    assert await run(mid) == "completed" and upstream.hosts() == {"127.0.0.1"}
    offered = {t["function"]["name"] for t in upstream.chats[1][1]["tools"]}
    assert "documents_search" in offered and not offered & {"web_search", "web_fetch", "github_read"}


async def test_agent_mode_from_a_conversation(registry, alice, upstream, workspace):
    c = await alice.conversation(operating_mode="agent")
    mission = event(await alice.say(c["id"], "Calcule 6*7 pour moi"), "mission")
    upstream.queue(Reply("", tools=[("calculator", {"expression": "6*7"})]), "La réponse est 42.")
    await handle({"type": "mission", "id": mission["id"]})
    messages = (await alice.get(f"/api/v1/conversations/{c['id']}")).json()["messages"]
    assert messages[-1]["content"] == "La réponse est 42." and messages[-1]["meta"]["mission_id"] == mission["id"]
    assert (await alice.delete(f"/api/v1/conversations/{c['id']}")).status_code == 204
    assert (await alice.get("/api/v1/missions")).json() == []


async def test_deleting_a_mission_erases_state_and_files(registry, alice, upstream, workspace):
    mid, _ = await sensitive(alice, upstream)
    async with session_maker()() as db:
        count = text("SELECT count(*) FROM checkpoints WHERE thread_id = :t")
        assert (await db.execute(count, {"t": mid})).scalar_one() > 0
        assert (await alice.delete(f"/api/v1/missions/{mid}")).status_code == 204
        assert (await db.execute(count, {"t": mid})).scalar_one() == 0
    assert not (workspace / mid).exists()


async def test_event_stream_ends_with_the_mission(registry, alice, upstream, workspace):
    from tests.conftest import parse_sse

    upstream.queue(plan(("analyste", [])), "R", OK, "Rapport")
    mid = await start(alice)
    await run(mid)
    events = parse_sse((await alice.get(f"/api/v1/missions/{mid}/events")).text)
    assert events[-1][0] == "end" and any(d.get("status") == "completed" for e, d in events if e == "mission")
    last = max(d["id"] for e, d in events if e == "event")
    r = await alice.get(f"/api/v1/missions/{mid}/events", headers={"Last-Event-ID": str(last)})
    assert not [e for e, _ in parse_sse(r.text) if e == "event"]


async def test_worker_process_runs_a_mission_end_to_end(registry, alice, upstream, workspace):
    from app.worker import consume

    upstream.queue(plan(("analyste", [])), "R", OK, "Rapport")
    mid = await start(alice)
    task = asyncio.create_task(consume(0))

    async def finished():
        return (await detail(alice, mid))["status"] == "completed"

    await wait_until(finished)
    task.cancel()


@pytest.mark.parametrize(
    "data",
    [None, {}, {"taches": []}, {"taches": [{"titre": "x"}]},
     {"taches": [{"id": "1", "description": "a", "depend_de": ["2"]}, {"id": "2", "description": "b", "depend_de": ["1"]}]}],
)  # fmt: skip
def test_bad_plans_are_rejected(data):
    with pytest.raises(ValueError):
        graph.validate_plan(data)


def test_plan_is_ordered_by_dependencies():
    data = {"taches": [{"id": "b", "description": "x", "depend_de": ["a"]}, {"id": "a", "description": "y"}]}
    assert [t["id"] for t in graph.validate_plan(data)] == ["a", "b"]


PROPOSAL = {"title": "Café", "objective": "Ouvrir un café à Lyon", "steps": ["Étudier le marché", "Chiffrer"]}


async def test_wordy_steps_are_shortened_on_screen_only(registry, alice, upstream):
    c = await alice.conversation()
    wordy = "Recenser " + "tous les cafés de la ville " * 12
    upstream.queue(Reply("", tools=[("mission_propose", {**PROPOSAL, "steps": [wordy, "Chiffrer"]})]))
    await alice.say(c["id"], "Fais-moi un business plan complet")
    proposal = (await last(alice, c))["meta"]["proposal"]
    assert len(proposal["steps"][0]) <= 140 and proposal["steps"][0].endswith("…")
    assert " ".join(wordy.split()) in proposal["objective"]


async def proposed(alice, upstream, **conv):
    c = await alice.conversation(**conv)
    upstream.queue(Reply("", tools=[("mission_propose", PROPOSAL)]))
    return c, await alice.say(c["id"], "Fais-moi un business plan complet pour mon café")


async def last(client, conversation):
    return (await client.get(f"/api/v1/conversations/{conversation['id']}")).json()["messages"][-1]


async def test_a_big_request_is_proposed_and_starts_only_once_accepted(registry, alice, upstream):
    c, stream = await proposed(alice, upstream)
    assert not [e for e in stream if e[0] == "mission"]
    assert (await alice.get("/api/v1/missions")).json() == []
    shown = await last(alice, c)
    assert "1. Étudier le marché" in shown["content"] and shown["content"].endswith("Je la lance ?")
    assert shown["meta"]["proposal"]["steps"] == PROPOSAL["steps"]

    mission = await detail(alice, event(await alice.say(c["id"], "Oui, vas-y !"), "mission")["id"])
    assert mission["title"] == "Café" and mission["mode"] == "mission"
    async with session_maker()() as db:
        row = await db.get_one(Mission, uuid.UUID(mission["id"]))
        # Les étapes viennent d'être acceptées : le plan n'est pas soumis une seconde fois.
        assert "Ouvrir un café à Lyon" in row.objective and not row.require_plan_approval
    # Un second « oui » est un message comme un autre.
    upstream.queue("Elle est déjà lancée.")
    assert not [e for e in await alice.say(c["id"], "oui") if e[0] == "mission"]
    assert len((await alice.get("/api/v1/missions")).json()) == 1


@pytest.mark.parametrize("answer", ["Non, réponds directement", "Oui mais sans les chiffres", "C'est quoi une mission ?"])
async def test_anything_but_a_clear_yes_starts_nothing(registry, alice, upstream, answer):
    c, _ = await proposed(alice, upstream)
    upstream.queue("Voici ma réponse.")
    assert not [e for e in await alice.say(c["id"], answer) if e[0] == "mission"]
    assert (await alice.get("/api/v1/missions")).json() == []
    offered = {t["function"]["name"] for t in upstream.chats[-1][1].get("tools") or []}
    assert "mission_propose" not in offered  # pas d'insistance juste après
    upstream.queue("Bien sûr.")
    assert not [e for e in await alice.say(c["id"], "oui") if e[0] == "mission"]


@pytest.mark.parametrize(("text_", "expected"), [
    ("Salut, ça va ?", False), ("Lance une mission sur les pompes à chaleur", True),
    ("Fais-moi un business plan complet", True), ("Écris un poème court", False),
])  # fmt: skip
async def test_the_proposal_is_offered_only_to_big_requests(registry, alice, upstream, text_, expected):
    c = await alice.conversation()
    upstream.queue("Réponse.")
    await alice.say(c["id"], text_)
    offered = {t["function"]["name"] for t in upstream.chats[-1][1].get("tools") or []}
    assert ("mission_propose" in offered) is expected


def test_a_clear_yes_in_french():
    from app.services.chat import MISSION_ACCEPT

    yes = ["oui", "Oui.", "ok", "Lance la mission", "vas-y lance", "oui s'il te plaît", "Oui, bien sûr", "D'accord Aira",
           "Aira, oui lance-la", "C'est parti !", "oui merci", "Oui tu peux la lancer"]  # fmt: skip
    no = ["non", "ne lance pas la mission", "oui mais plus court", "pas maintenant", "la mission", "maintenant", "",
          "ok et la météo ?"]  # fmt: skip
    assert [x for x in yes if not MISSION_ACCEPT.fullmatch(x)] == []
    assert [x for x in no if MISSION_ACCEPT.fullmatch(x)] == []
