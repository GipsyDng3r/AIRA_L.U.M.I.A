"""Orchestration LangGraph d'une mission.

planifier → valider_plan → preparer → raisonner ⇄ agir → verifier → (corriger | tâche suivante) → rapport

Chaque nœud effectue une seule action coûteuse ou externe : l'état est enregistré après chacune, ce qui
permet de suspendre, reprendre et survivre à un redémarrage sans refaire le travail.
"""

import re
from dataclasses import asdict
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import interrupt

from app.agents.runtime import MissionRuntime
from app.core.errors import NexusError
from app.providers.base import ChatMessage, Image, ToolCall
from app.router.classifier import Task, classify
from app.router.escalation import extract_json
from app.tools.base import INJECTION_NOTICE, args_hash, authorize, execute, wrap_untrusted

URL = re.compile(r"https?://[^\s<>\"'\])}]+[^\s<>\"'\])}.,;:!?]")
MAX_TASKS = 8
MAX_TASK_STEPS = 14
MAX_REPEATS = 3

AGENTS: dict[str, dict[str, Any]] = {
    "orchestrateur": {
        "label": "Orchestrateur",
        "description": "Comprend l'objectif, coordonne les agents, contrôle le budget et rédige le rapport final.",
        "prompt": "Tu es l'orchestrateur de NEXUS AI. Tu rédiges des rapports fidèles aux résultats obtenus : tu "
        "n'inventes rien, tu cites les sources et tu signales clairement ce qui a échoué ou n'a pas été vérifié.",
    },
    "planificateur": {
        "label": "Planificateur",
        "description": "Découpe l'objectif en tâches ordonnées, avec dépendances et critères de réussite.",
        "prompt": "Tu es l'agent planificateur de NEXUS AI. Tu produis le plan le plus court qui atteigne l'objectif.",
    },
    "recherche": {
        "label": "Recherche",
        "description": "Cherche dans les documents et sur le Web, extrait, synthétise et cite ses sources.",
        "prompt": "Tu es l'agent de recherche de NEXUS AI. Appuie chaque affirmation sur une source consultée avec "
        "tes outils et cite son adresse exacte ou le nom du document. N'invente jamais une source.",
        "task": Task.WEB_SEARCH,
    },
    "developpeur": {
        "label": "Développeur",
        "description": "Écrit, analyse, corrige et teste du code dans un espace de travail isolé.",
        "prompt": "Tu es l'agent développeur de NEXUS AI. Écris les fichiers dans l'espace de travail et, si le "
        "terminal est disponible, exécute les tests. Ne prétends jamais avoir exécuté ce que tu n'as pas exécuté.",
        "task": Task.CODING,
    },
    "analyste": {
        "label": "Analyste",
        "description": "Analyse des documents, extrait et compare des données, produit des rapports structurés.",
        "prompt": "Tu es l'agent analyste de NEXUS AI. Utilise la calculatrice pour les calculs et indique d'où "
        "vient chaque donnée.",
        "task": Task.DOCUMENTS,
    },
    "verificateur": {
        "label": "Vérificateur",
        "description": "Contrôle les résultats, relève les incohérences et demande des corrections.",
        "prompt": "Tu es l'agent vérificateur de NEXUS AI. Tu es exigeant et factuel : tu compares le résultat au "
        "critère et aux actions réellement effectuées.",
    },
}
EXECUTORS = ("recherche", "developpeur", "analyste")


class State(TypedDict, total=False):
    plan: list[dict[str, Any]]
    index: int
    messages: list[dict[str, Any]]
    pending: list[dict[str, Any]]
    task_steps: int
    corrections: int
    actions: list[dict[str, Any]]  # outils réellement exécutés pour la tâche en cours
    draft: str
    results: dict[str, dict[str, Any]]
    known_urls: list[str]
    report: str


def dump(m: ChatMessage) -> dict[str, Any]:
    return asdict(m)


def load(d: dict[str, Any]) -> ChatMessage:
    d = dict(d)
    d["images"] = [Image(**i) for i in d.get("images", [])]
    d["tool_calls"] = [ToolCall(**c) for c in d.get("tool_calls", [])]
    return ChatMessage(**d)


def validate_plan(data: object) -> list[dict[str, Any]]:
    """Normalise le plan du modèle et l'ordonne selon les dépendances. Lève ValueError s'il est inexploitable."""
    raw = data.get("taches") if isinstance(data, dict) else None
    if not isinstance(raw, list) or not raw:
        raise ValueError("plan vide")
    tasks: dict[str, dict[str, Any]] = {}
    for i, t in enumerate(raw[:MAX_TASKS], 1):
        if not isinstance(t, dict) or not str(t.get("description") or "").strip():
            raise ValueError("tâche incomplète")
        agent = t.get("agent")
        tid = str(t.get("id") or i)
        if tid in tasks:
            raise ValueError("identifiants en double")
        tasks[tid] = {
            "id": tid,
            "title": str(t.get("titre") or f"Tâche {i}")[:150],
            "description": str(t["description"])[:4000],
            "agent": agent if agent in EXECUTORS else "analyste",
            "depends_on": [str(d) for d in t.get("depend_de") or []],
            "criterion": str(t.get("critere") or "Le résultat répond à la description.")[:1000],
            "status": "pending",
        }
    for t in tasks.values():
        t["depends_on"] = [d for d in t["depends_on"] if d in tasks and d != t["id"]]
    ordered: list[dict[str, Any]] = []
    done: set[str] = set()
    while len(ordered) < len(tasks):
        ready = [t for t in tasks.values() if t["id"] not in done and set(t["depends_on"]) <= done]
        if not ready:
            raise ValueError("dépendances circulaires")
        ordered += ready
        done |= {t["id"] for t in ready}
    return ordered


PLAN_FORMAT = """Réponds en JSON :
{"taches": [{"id": "1", "titre": "…", "description": "consigne complète et autonome",
"agent": "recherche|developpeur|analyste", "depend_de": [], "critere": "condition vérifiable de réussite"}]}
Entre 1 et 6 tâches. N'ajoute pas de tâche de vérification ni de rapport final : elles sont automatiques."""


async def plan_node(state: State, runtime: Runtime[MissionRuntime]) -> State:
    rt = runtime.context
    await rt.step("planificateur")
    base: State = {"index": 0, "results": {}, "known_urls": URL.findall(rt.objective)}
    if rt.mode == "agent":
        a = classify(rt.objective)
        agent = "developpeur" if a.needs_code else "recherche" if a.needs_search else "analyste"
        plan = [
            {"id": "1", "title": "Répondre à la demande", "description": rt.objective, "agent": agent,
             "depends_on": [], "criterion": "La demande est satisfaite.", "status": "pending"}
        ]  # fmt: skip
    else:
        await rt.emit("analyse", "Analyse de l'objectif et création du plan", "planificateur")
        available = []
        for name in EXECUTORS:
            tools = await rt.tools_for(rt.tool_context(name, []))
            available.append(f"- {name} : {AGENTS[name]['description']} Outils : {', '.join(tools) or 'aucun'}.")
        messages = [
            ChatMessage("system", f"{AGENTS['planificateur']['prompt']}\n\nAgents :\n" + "\n".join(available)
                        + f"\n\n{PLAN_FORMAT}"),
            ChatMessage("user", f"Objectif de la mission :\n{rt.objective}"),
        ]  # fmt: skip
        plan = []
        for _attempt in range(2):
            r = await rt.call("planificateur", messages, json_mode=True, task=Task.STRUCTURED, complexity=0.6)
            try:
                plan = validate_plan(extract_json(r.text))
                break
            except ValueError as exc:
                messages += [
                    ChatMessage("assistant", r.text or "(vide)"),
                    ChatMessage("user", f"Plan refusé : {exc}. Corrige-le en respectant le format JSON."),
                ]
        if not plan:
            raise NexusError("Le planificateur n'a pas produit de plan exploitable.", code="plan_invalide")
    cost = await rt.estimate(plan)
    await rt.update(plan=plan, estimated_cost=cost)
    await rt.emit(
        "plan", f"Plan de {len(plan)} tâche(s)", "planificateur", plan=plan,
        estimated_cost=float(cost) if cost is not None else None,
    )  # fmt: skip
    return {**base, "plan": plan}


async def approve_plan_node(state: State, runtime: Runtime[MissionRuntime]) -> State:
    rt = runtime.context
    if not rt.require_plan_approval or rt.mode == "agent":
        return {}
    approval = await rt.find_approval("plan")
    if approval is None:
        approval = await rt.request_approval(kind="plan", call_id="plan", risk="medium", args={"plan": state["plan"]})
        await rt.emit("validation", "Le plan attend ta validation", approval_id=str(approval.id), type="plan")
    if approval.status == "pending":
        interrupt({"kind": "plan"})
    if approval.status == "denied":
        raise NexusError("Plan refusé par l'utilisateur." + (f" {approval.note}" if approval.note else ""),
                         code="plan_refuse")  # fmt: skip
    return {}


async def prepare_node(state: State, runtime: Runtime[MissionRuntime]) -> State:
    rt = runtime.context
    task = state["plan"][state["index"]]
    await rt.step(task["agent"])
    plan = [{**t, "status": "running"} if t["id"] == task["id"] else t for t in state["plan"]]
    await rt.update(plan=plan)
    await rt.emit("tache", task["title"], task["agent"], task=task["id"])
    inputs = "\n\n".join(
        wrap_untrusted(f"résultat de la tâche {d}", state["results"][d]["output"]) for d in task["depends_on"]
    )
    system = (
        f"{AGENTS[task['agent']]['prompt']}\n\n{INJECTION_NOTICE}\n\nTravaille en français, de façon autonome, sans "
        "poser de question. Quand la tâche est finie, réponds avec le résultat complet, sans appeler d'outil. Si "
        "une action est refusée ou un outil manque, dis-le et ne prétends pas l'avoir faite."
    )
    prompt = f"Objectif général :\n{rt.objective}\n\nTa tâche : {task['title']}\n{task['description']}\n\nCritère de "
    prompt += f"réussite : {task['criterion']}" + (f"\n\nÉléments déjà obtenus :\n{inputs}" if inputs else "")
    return {
        "plan": plan, "messages": [dump(ChatMessage("system", system)), dump(ChatMessage("user", prompt))],
        "pending": [], "task_steps": 0, "corrections": 0, "actions": [], "draft": "",
    }  # fmt: skip


async def reason_node(state: State, runtime: Runtime[MissionRuntime]) -> State:
    rt = runtime.context
    task = state["plan"][state["index"]]
    agent = task["agent"]
    await rt.step(agent)
    messages = [load(m) for m in state["messages"]]
    steps = state["task_steps"] + 1
    tools = await rt.tools_for(rt.tool_context(agent, state["known_urls"]))
    if steps >= MAX_TASK_STEPS:
        messages.append(ChatMessage("user", "Tu as atteint la limite d'étapes. Conclus maintenant, sans outil."))
        tools = {}
    r = await rt.call(
        agent, messages, tools=[t.definition() for t in tools.values()], task=AGENTS[agent]["task"], complexity=0.6
    )
    messages.append(ChatMessage("assistant", r.text, tool_calls=r.tool_calls, extra=r.extra))
    return {
        "messages": [dump(m) for m in messages],
        "pending": [asdict(c) for c in r.tool_calls],
        "task_steps": steps,
        "draft": r.text,
    }


async def act_node(state: State, runtime: Runtime[MissionRuntime]) -> State:
    """Exécute un seul appel d'outil, après contrôle d'accès et, au besoin, accord de l'utilisateur."""
    rt = runtime.context
    task = state["plan"][state["index"]]
    agent = task["agent"]
    call = ToolCall(**state["pending"][0])
    fingerprint = args_hash(call.name, call.arguments)
    ctx = rt.tool_context(agent, state["known_urls"])
    spec = (await rt.tools_for(ctx)).get(call.name)
    key = f"{task['id']}:{state['task_steps']}:{state['corrections']}:{call.id}"[:200]
    executed = False

    if spec is None:
        output = "ACTION REFUSÉE : cet outil n'existe pas ou ne t'est pas accessible."
        await rt.emit("refus", f"{call.name} : accès refusé", agent, tool=call.name[:100])
    elif sum(a["hash"] == fingerprint for a in state["actions"]) >= MAX_REPEATS:
        output = "BOUCLE DÉTECTÉE : tu as déjà fait cet appel à l'identique. Change d'approche ou conclus."
        await rt.emit("boucle", f"Répétition bloquée : {spec.label}", agent, tool=spec.name)
    else:
        auth = authorize(ctx, spec, call.arguments, await rt.policy(spec.name))
        approval = await rt.find_approval(key)
        if auth.verdict == "ask":
            if approval is None:
                approval = await rt.request_approval(
                    call_id=key, tool=spec.name, risk=auth.risk, args=call.arguments, args_hash=fingerprint
                )
                await rt.emit(
                    "validation", f"{spec.label} attend ta validation", agent,
                    approval_id=str(approval.id), tool=spec.name, risk=auth.risk, type="tool",
                )  # fmt: skip
            if approval.status == "pending":
                interrupt({"kind": "tool", "approval_id": str(approval.id)})
        if approval and approval.status == "denied":
            output = "ACTION REFUSÉE par l'utilisateur." + (f" Motif : {approval.note}" if approval.note else "")
            await rt.emit("refus", f"{spec.label} refusé par l'utilisateur", agent, tool=spec.name)
        else:
            await rt.step(agent)
            output = await execute(ctx, spec, call.arguments, approval.id if approval else None)
            executed = "ACTION REFUSÉE" not in output[:40]
            await rt.emit("outil", spec.label, agent, tool=spec.name, args=call.arguments, output=output[:2000])

    messages = [*state["messages"], dump(ChatMessage("tool", output, tool_call_id=call.id, tool_name=call.name))]
    return {
        "messages": messages,
        "pending": state["pending"][1:],
        "known_urls": sorted(ctx.known_urls),
        "actions": [*state["actions"], {"tool": call.name, "hash": fingerprint, "executed": executed}],
    }


async def verify_node(state: State, runtime: Runtime[MissionRuntime]) -> State:
    rt = runtime.context
    task = state["plan"][state["index"]]
    if rt.mode == "agent":
        return _finish_task(state, task, "done", [])
    await rt.step("verificateur")
    done = [a["tool"] for a in state["actions"] if a["executed"]]
    unseen = [u for u in URL.findall(state["draft"]) if u not in state["known_urls"]]
    facts = f"Outils réellement exécutés : {', '.join(done) or 'aucun'}."
    if unseen:
        facts += " Adresses citées sans avoir été obtenues par un outil : " + ", ".join(unseen[:10]) + "."
    prompt = (
        f"Tâche : {task['description']}\nCritère : {task['criterion']}\n{facts}\n\nRésultat à contrôler :\n"
        f"{wrap_untrusted('résultat', state['draft'])}\n\nRéponds en JSON : "
        '{"conforme": true, "problemes": ["…"]}. Refuse si le critère n\'est pas atteint, si le résultat prétend '
        "une action non exécutée ou cite une source jamais consultée."
    )
    r = await rt.call(
        "verificateur",
        [ChatMessage("system", f"{AGENTS['verificateur']['prompt']}\n{INJECTION_NOTICE}"), ChatMessage("user", prompt)],
        json_mode=True, task=Task.STRUCTURED, complexity=0.5,
    )  # fmt: skip
    data = extract_json(r.text)
    if not isinstance(data, dict) or not isinstance(data.get("conforme"), bool):
        await rt.emit("verification", "Verdict illisible : résultat non vérifié", "verificateur", ok=None)
        return _finish_task(state, task, "unverified", ["Le verdict du vérificateur était illisible."])
    issues = [str(p)[:500] for p in data.get("problemes") or []][:10]
    if data["conforme"]:
        await rt.emit("verification", f"« {task['title']} » est conforme", "verificateur", ok=True)
        return _finish_task(state, task, "done", [])
    await rt.emit("verification", f"« {task['title']} » est à corriger", "verificateur", ok=False, issues=issues)
    if state["corrections"] >= rt.limits["max_corrections"]:
        return _finish_task(state, task, "non_compliant", issues)
    feedback = "Le vérificateur refuse ce résultat :\n- " + "\n- ".join(issues or ["critère non atteint"])
    messages = [*state["messages"], dump(ChatMessage("user", feedback + "\nCorrige et redonne le résultat complet."))]
    return {"messages": messages, "corrections": state["corrections"] + 1, "task_steps": 0, "draft": ""}


def _finish_task(state: State, task: dict[str, Any], status: str, issues: list[str]) -> State:
    results = {**state["results"], task["id"]: {"output": state["draft"], "status": status, "issues": issues}}
    plan = [{**t, "status": status, "issues": issues} if t["id"] == task["id"] else t for t in state["plan"]]
    return {"results": results, "plan": plan, "index": state["index"] + 1}


STATUS_TEXT = {
    "done": "terminée et vérifiée",
    "unverified": "terminée, non vérifiée",
    "non_compliant": "non conforme malgré les corrections",
    "running": "interrompue",
    "pending": "non commencée",
}


def status_table(plan: list[dict[str, Any]]) -> str:
    """Bilan calculé, indépendant de ce que le modèle écrit dans son rapport."""
    lines = [f"- **{t['title']}** ({AGENTS[t['agent']]['label']}) : {STATUS_TEXT[t['status']]}"
             + (f" ({' ; '.join(t['issues'])})" if t.get("issues") else "") for t in plan]  # fmt: skip
    return "\n\n---\n**État des tâches**\n" + "\n".join(lines)


async def report_node(state: State, runtime: Runtime[MissionRuntime]) -> State:
    rt = runtime.context
    await rt.update(plan=state["plan"])
    if rt.mode == "agent":
        return {"report": state["results"]["1"]["output"]}
    await rt.step("orchestrateur")
    parts = "\n\n".join(
        f"## {t['title']} ({STATUS_TEXT[t['status']]})\n"
        + wrap_untrusted(f"tâche {t['id']}", state["results"][t["id"]]["output"])
        for t in state["plan"]
    )
    prompt = f"Objectif :\n{rt.objective}\n\nRésultats :\n{parts}\n\nRédige le rapport final en Markdown."
    r = await rt.call(
        "orchestrateur",
        [ChatMessage("system", f"{AGENTS['orchestrateur']['prompt']}\n{INJECTION_NOTICE}"), ChatMessage("user", prompt)],
        task=Task.WRITING, complexity=0.55,
    )  # fmt: skip
    return {"report": r.text + status_table(state["plan"])}


def after_reason(state: State) -> str:
    return "agir" if state["pending"] else "verifier"


def after_act(state: State) -> str:
    return "agir" if state["pending"] else "raisonner"


def after_verify(state: State) -> str:
    current = state["plan"][min(state["index"], len(state["plan"]) - 1)]
    if state["index"] >= len(state["plan"]):
        return "rapport"
    return "preparer" if current["status"] == "pending" else "raisonner"


def build_graph(checkpointer: Any = None) -> Any:
    g = StateGraph(State, context_schema=MissionRuntime)
    g.add_node("planifier", plan_node)
    g.add_node("valider_plan", approve_plan_node)
    g.add_node("preparer", prepare_node)
    g.add_node("raisonner", reason_node)
    g.add_node("agir", act_node)
    g.add_node("verifier", verify_node)
    g.add_node("rapport", report_node)
    g.add_edge(START, "planifier")
    g.add_edge("planifier", "valider_plan")
    g.add_edge("valider_plan", "preparer")
    g.add_edge("preparer", "raisonner")
    g.add_conditional_edges("raisonner", after_reason, ["agir", "verifier"])
    g.add_conditional_edges("agir", after_act, ["agir", "raisonner"])
    g.add_conditional_edges("verifier", after_verify, ["preparer", "raisonner", "rapport"])
    g.add_edge("rapport", END)
    return g.compile(checkpointer=checkpointer)
