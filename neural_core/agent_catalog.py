from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum


class AgentStatus(StrEnum):
    IMPLEMENTED = "implemented"
    PLANNED = "planned"


class RuntimeTarget(StrEnum):
    DESKTOP = "desktop"
    ANDROID = "android"
    SHARED = "shared"


@dataclass(frozen=True, slots=True)
class AgentSpec:
    agent_id: str
    title: str
    responsibility: str
    runtime: RuntimeTarget
    status: AgentStatus
    phase: int
    allowed_data: tuple[str, ...]
    may_propose_memory: bool = True
    may_execute_actions: bool = False


AGENT_CATALOG: tuple[AgentSpec, ...] = (
    AgentSpec(
        agent_id="market",
        title="MARKET",
        responsibility="Collect and normalize public market data; report freshness and gaps.",
        runtime=RuntimeTarget.SHARED,
        status=AgentStatus.PLANNED,
        phase=1,
        allowed_data=("market_data.public_read_only",),
    ),
    AgentSpec(
        agent_id="research",
        title="RESEARCH",
        responsibility="Search approved documents and public research; attach source references.",
        runtime=RuntimeTarget.SHARED,
        status=AgentStatus.PLANNED,
        phase=1,
        allowed_data=("research.public_read_only", "memory.approved_read_only"),
    ),
    AgentSpec(
        agent_id="bull",
        title="BULL",
        responsibility="Build the strongest evidence-backed supporting thesis.",
        runtime=RuntimeTarget.SHARED,
        status=AgentStatus.IMPLEMENTED,
        phase=2,
        allowed_data=("market_data.public_read_only", "research.public_read_only", "memory.approved_read_only"),
    ),
    AgentSpec(
        agent_id="bear",
        title="BEAR",
        responsibility="Challenge the thesis and identify downside, invalidation and missing evidence.",
        runtime=RuntimeTarget.SHARED,
        status=AgentStatus.IMPLEMENTED,
        phase=2,
        allowed_data=("market_data.public_read_only", "research.public_read_only", "memory.approved_read_only"),
    ),
    AgentSpec(
        agent_id="strategy",
        title="STRATEGY",
        responsibility="Translate reviewed evidence into a testable, non-executing strategy proposal.",
        runtime=RuntimeTarget.DESKTOP,
        status=AgentStatus.PLANNED,
        phase=3,
        allowed_data=("market_data.public_read_only", "research.public_read_only", "debate.reports"),
    ),
    AgentSpec(
        agent_id="strategy_author",
        title="STRATEGY_AUTHOR",
        responsibility="Write versioned strategy specifications, assumptions and validation criteria.",
        runtime=RuntimeTarget.DESKTOP,
        status=AgentStatus.PLANNED,
        phase=3,
        allowed_data=("debate.reports", "strategy.proposals", "research.public_read_only"),
    ),
    AgentSpec(
        agent_id="risk",
        title="RISK",
        responsibility="Assess exposure, drawdown, liquidity, data quality and strategy failure modes.",
        runtime=RuntimeTarget.SHARED,
        status=AgentStatus.PLANNED,
        phase=4,
        allowed_data=("market_data.public_read_only", "debate.reports", "strategy.proposals"),
    ),
    AgentSpec(
        agent_id="critic",
        title="CRITIC",
        responsibility="Independently audit BULL and BEAR claims, evidence quality and unresolved uncertainty.",
        runtime=RuntimeTarget.SHARED,
        status=AgentStatus.IMPLEMENTED,
        phase=5,
        allowed_data=("debate.reports", "market_data.public_read_only", "research.public_read_only"),
    ),
)


class AgentCatalog:
    """Immutable product-level agent map; it does not grant runtime capabilities."""

    def __init__(self, specs: tuple[AgentSpec, ...] = AGENT_CATALOG) -> None:
        ids = [spec.agent_id for spec in specs]
        if len(ids) != len(set(ids)):
            raise ValueError("agent catalog IDs must be unique")
        for spec in specs:
            if not spec.agent_id or not spec.title or not spec.responsibility:
                raise ValueError("agent catalog entries require an ID, title and responsibility")
            if spec.phase < 1:
                raise ValueError("agent phase must be positive")
            if spec.may_execute_actions:
                raise ValueError("catalog agents cannot execute actions")
            if not spec.allowed_data:
                raise ValueError("agent must declare its data boundaries")
        self._specs = {spec.agent_id: spec for spec in specs}

    def get(self, agent_id: str) -> AgentSpec | None:
        return self._specs.get(agent_id)

    def all(self) -> tuple[AgentSpec, ...]:
        return tuple(sorted(self._specs.values(), key=lambda spec: (spec.phase, spec.agent_id)))

    def by_status(self, status: AgentStatus) -> tuple[AgentSpec, ...]:
        return tuple(spec for spec in self.all() if spec.status == status)

    def implemented_ids(self) -> frozenset[str]:
        return frozenset(spec.agent_id for spec in self._specs.values() if spec.status == AgentStatus.IMPLEMENTED)
