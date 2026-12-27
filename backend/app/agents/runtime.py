"""Contexte d'exécution d'une mission : limites, journal et appels de modèles."""

import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select, update

from app.core.errors import NexusError, NoModelAvailable
from app.database.session import session_maker
from app.models import Approval, Mission, MissionEvent
from app.providers.base import ChatMessage, ToolDefinition
from app.router.classifier import Task, classify
from app.router.registry import load_models
from app.router.selector import Constraints, Strategy
from app.router.selector import select as select_model
from app.services import llm
from app.tools.base import ToolContext, ToolSpec, static_denial, user_policies
from app.tools.mcp import all_tools

DEFAULT_LIMITS = {"max_steps": 60, "max_model_calls": 40, "timeout_seconds": 1800, "max_corrections": 2}
HARD_LIMITS = {"max_steps": 300, "max_model_calls": 200, "timeout_seconds": 14400, "max_corrections": 4}


class LimitReached(NexusError):
    code = "limite_mission"


@dataclass
class MissionRuntime:
    mission_id: uuid.UUID
    user_id: uuid.UUID
    objective: str
    mode: str
    privacy: str
    strategy: Strategy
    forced_model: str | None
    conversation_id: uuid.UUID | None
    project_id: uuid.UUID | None
    require_plan_approval: bool
    limits: dict[str, int]
    steps: int = 0
    model_calls: int = 0
    active_before: float = 0
    started: float = field(default_factory=time.monotonic)

    @classmethod
    def of(cls, m: Mission) -> "MissionRuntime":
        return cls(
            m.id, m.user_id, m.objective, m.mode, m.privacy_mode, Strategy(m.strategy), m.forced_model,
            m.conversation_id, m.project_id, m.require_plan_approval, {**DEFAULT_LIMITS, **m.limits},
            m.steps, m.model_calls, m.active_seconds,
        )  # fmt: skip

    @property
    def active_seconds(self) -> float:
        return self.active_before + time.monotonic() - self.started

    async def step(self, agent: str) -> None:
        """À appeler au début de chaque étape : applique les limites et publie l'agent actif."""
        self.steps += 1
        if self.steps > self.limits["max_steps"]:
            raise LimitReached(f"Nombre maximal d'étapes atteint ({self.limits['max_steps']}).")
        if self.active_seconds > self.limits["timeout_seconds"]:
            raise LimitReached("Durée maximale de la mission atteinte.")
        async with session_maker()() as db:
            await db.execute(
                update(Mission)
                .where(Mission.id == self.mission_id)
                .values(steps=self.steps, model_calls=self.model_calls, current_agent=agent)
            )
            await db.commit()

    async def emit(self, kind: str, summary: str, agent: str = "orchestrateur", **data: Any) -> None:
        async with session_maker()() as db:
            db.add(MissionEvent(mission_id=self.mission_id, kind=kind, agent=agent, summary=summary, data=data))
            await db.commit()

    async def update(self, **values: Any) -> None:
        async with session_maker()() as db:
            await db.execute(update(Mission).where(Mission.id == self.mission_id).values(**values))
            await db.commit()

    async def call(
        self,
        agent: str,
        messages: list[ChatMessage],
        *,
        tools: list[ToolDefinition] | None = None,
        json_mode: bool = False,
        task: Task = Task.AGENTIC,
        complexity: float = 0.55,
    ) -> llm.Result:
        if self.model_calls >= self.limits["max_model_calls"]:
            raise LimitReached(f"Nombre maximal d'appels de modèles atteint ({self.limits['max_model_calls']}).")
        self.model_calls += 1
        analysis = classify("")
        analysis.task, analysis.complexity = task, complexity
        analysis.needs_code = task == Task.CODING
        analysis.expected_output_tokens = 1500
        result = await llm.complete(
            llm.CallContext(
                user_id=self.user_id, privacy=self.privacy, strategy=self.strategy, forced_model=self.forced_model,
                conversation_id=self.conversation_id, mission_id=self.mission_id, agent=agent, kind="mission",
            ),
            messages, analysis, tools=tools, json_mode=json_mode,
        )  # fmt: skip
        await self.emit(
            "modele", f"{result.decision.model.name}", agent, model=result.decision.model.id,
            reasons=result.decision.reasons, attempts=len(result.attempts), **result.cost.public(),
        )  # fmt: skip
        return result

    def tool_context(self, agent: str, known_urls: list[str]) -> ToolContext:
        return ToolContext(
            self.user_id, self.privacy, agent, self.mission_id, self.project_id, set(known_urls)
        )

    async def tools_for(self, ctx: ToolContext) -> dict[str, ToolSpec]:
        """Outils réellement utilisables : ceux que l'agent n'a pas le droit d'employer ne lui sont pas montrés."""
        async with session_maker()() as db:
            tools, policies = await all_tools(db, self.user_id), await user_policies(db, self.user_id)
        return {n: t for n, t in tools.items() if static_denial(ctx, t, policies.get(n)) is None}

    async def policy(self, tool: str) -> str | None:
        async with session_maker()() as db:
            return (await user_policies(db, self.user_id)).get(tool)

    async def find_approval(self, call_id: str) -> Approval | None:
        async with session_maker()() as db:
            return (
                await db.execute(
                    select(Approval).where(Approval.mission_id == self.mission_id, Approval.call_id == call_id)
                )
            ).scalar_one_or_none()

    async def request_approval(self, **values: Any) -> Approval:
        async with session_maker()() as db:
            a = Approval(id=uuid.uuid4(), user_id=self.user_id, mission_id=self.mission_id, **values)
            db.add(a)
            await db.commit()
            return a

    async def estimate(self, plan: list[dict[str, Any]]) -> Decimal | None:
        """Ordre de grandeur : environ quatre échanges par tâche, plus la vérification et le rapport."""
        analysis = classify("")
        analysis.task, analysis.complexity, analysis.needs_tools = Task.AGENTIC, 0.55, True
        analysis.input_tokens, analysis.expected_output_tokens = 4000, 900
        async with session_maker()() as db:
            models = await load_models(db)
        try:
            d = select_model(
                models, analysis, self.strategy, Constraints(local_only=self.privacy == "local"), self.forced_model
            )
        except NoModelAvailable:
            return None
        return d.estimated_cost * (len(plan) * 5 + 1) if d.estimated_cost is not None else None


def utcnow() -> datetime:
    return datetime.now(UTC)
