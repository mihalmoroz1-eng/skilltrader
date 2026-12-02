from __future__ import annotations

import asyncio
import hashlib
import json
import sqlite3
import threading
import time
import uuid
from dataclasses import asdict, dataclass
from enum import StrEnum
from pathlib import Path
from typing import Any, Protocol


MAX_OBJECTIVE_CHARS = 4_000
MAX_REPORT_CHARS = 16_000
MAX_MEMORY_CHARS = 8_000
MAX_TASK_ATTEMPTS = 3


class TaskStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    WAITING_FOR_HUMAN = "waiting_for_human"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class PolicyDecision(StrEnum):
    ALLOW = "allow"
    DENY = "deny"
    REQUIRE_APPROVAL = "require_approval"


@dataclass(frozen=True, slots=True)
class Task:
    id: str
    objective: str
    status: TaskStatus
    created_at: int
    updated_at: int
    attempt: int
    max_attempts: int
    result_json: str | None
    failure_code: str | None


@dataclass(frozen=True, slots=True)
class AgentReport:
    agent_id: str
    status: str
    summary: str
    claims: tuple[str, ...] = ()
    limitations: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class PolicyResult:
    decision: PolicyDecision
    reason: str


class AgentWorker(Protocol):
    agent_id: str

    async def run(self, objective: str, context: dict[str, Any]) -> AgentReport: ...


class PolicyEngine:
    """Fail-closed capability gate. Model output never grants capabilities."""

    DENIED_ACTIONS = frozenset({
        "shell.execute",
        "filesystem.delete",
        "credentials.read",
        "exchange.private_api",
        "exchange.order",
        "trading.live",
        "network.write",
        "device.security.change",
    })
    APPROVAL_ACTIONS = frozenset({
        "filesystem.write",
        "model.download",
        "device.pair",
        "task.expensive_compute",
    })
    ALLOWED_ACTIONS = frozenset({
        "task.create",
        "market_data.read",
        "research.read",
        "memory.read",
        "memory.propose",
        "local_model.infer",
        "filesystem.read",
    })

    def evaluate(self, action: str, granted_capabilities: frozenset[str] = frozenset()) -> PolicyResult:
        if not isinstance(action, str) or not action.strip():
            return PolicyResult(PolicyDecision.DENY, "invalid_action")
        if action in self.DENIED_ACTIONS:
            return PolicyResult(PolicyDecision.DENY, "action_forbidden_by_product_policy")
        if action in self.APPROVAL_ACTIONS:
            return PolicyResult(PolicyDecision.REQUIRE_APPROVAL, "owner_approval_required")
        if action not in self.ALLOWED_ACTIONS:
            return PolicyResult(PolicyDecision.DENY, "action_not_in_safe_allowlist")
        if action not in granted_capabilities:
            return PolicyResult(PolicyDecision.DENY, "capability_not_granted")
        return PolicyResult(PolicyDecision.ALLOW, "explicit_capability_granted")


class TaskStore:
    """SQLite event journal and transactional outbox for one device."""

    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        if self.database_path != ":memory:":
            Path(self.database_path).expanduser().parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._connection = sqlite3.connect(
            self.database_path, isolation_level=None, check_same_thread=False, timeout=10
        )
        self._connection.row_factory = sqlite3.Row
        self._connection.execute("PRAGMA foreign_keys = ON")
        self._connection.execute("PRAGMA busy_timeout = 10000")
        if self.database_path != ":memory:":
            self._connection.execute("PRAGMA journal_mode = WAL")
            self._connection.execute("PRAGMA synchronous = FULL")
        self._initialize()

    def _initialize(self) -> None:
        with self._lock:
            self._connection.executescript("""
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY,
                    objective TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    attempt INTEGER NOT NULL DEFAULT 0,
                    max_attempts INTEGER NOT NULL,
                    result_json TEXT,
                    failure_code TEXT,
                    idempotency_key TEXT UNIQUE
                );
                CREATE TABLE IF NOT EXISTS task_events (
                    id TEXT PRIMARY KEY,
                    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                    event_type TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    occurred_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_task_events_task_time
                    ON task_events(task_id, occurred_at);
                CREATE TABLE IF NOT EXISTS outbox (
                    id TEXT PRIMARY KEY,
                    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                    effect_type TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    delivered_at INTEGER,
                    UNIQUE(task_id, effect_type, id)
                );
                CREATE INDEX IF NOT EXISTS idx_outbox_pending
                    ON outbox(delivered_at, created_at);
                CREATE TABLE IF NOT EXISTS memories (
                    id TEXT PRIMARY KEY,
                    content TEXT NOT NULL,
                    source_type TEXT NOT NULL,
                    source_digest TEXT NOT NULL,
                    approved INTEGER NOT NULL CHECK (approved IN (0, 1)),
                    created_at INTEGER NOT NULL,
                    expires_at INTEGER,
                    archived_at INTEGER
                );
                CREATE INDEX IF NOT EXISTS idx_memories_active
                    ON memories(approved, archived_at, expires_at, created_at);
            """)

    def close(self) -> None:
        with self._lock:
            self._connection.close()

    def create_task(
        self, objective: str, *, max_attempts: int = 2, idempotency_key: str | None = None
    ) -> Task:
        objective = objective.strip() if isinstance(objective, str) else ""
        if not objective or len(objective) > MAX_OBJECTIVE_CHARS:
            raise ValueError(f"objective must contain 1..{MAX_OBJECTIVE_CHARS} characters")
        if isinstance(max_attempts, bool) or not isinstance(max_attempts, int) or not 1 <= max_attempts <= MAX_TASK_ATTEMPTS:
            raise ValueError(f"max_attempts must be between 1 and {MAX_TASK_ATTEMPTS}")
        if idempotency_key is not None and (
            not isinstance(idempotency_key, str) or not 8 <= len(idempotency_key) <= 128
        ):
            raise ValueError("idempotency_key must contain 8..128 characters")

        now = int(time.time() * 1000)
        task_id = str(uuid.uuid4())
        with self._lock:
            self._connection.execute("BEGIN IMMEDIATE")
            try:
                if idempotency_key:
                    existing = self._connection.execute(
                        "SELECT * FROM tasks WHERE idempotency_key = ?", (idempotency_key,)
                    ).fetchone()
                    if existing:
                        if existing["objective"] != objective:
                            raise ValueError("idempotency key was already used for another objective")
                        self._connection.execute("COMMIT")
                        return self._to_task(existing)
                self._connection.execute(
                    """INSERT INTO tasks
                    (id, objective, status, created_at, updated_at, max_attempts, idempotency_key)
                    VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (task_id, objective, TaskStatus.QUEUED.value, now, now, max_attempts, idempotency_key),
                )
                self._append_event_locked(task_id, "task.queued", {"objective_digest": self._digest(objective)}, now)
                self._connection.execute(
                    "INSERT INTO outbox (id, task_id, effect_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)",
                    (str(uuid.uuid4()), task_id, "task.created", json.dumps({"task_id": task_id}), now),
                )
                row = self._connection.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
                self._connection.execute("COMMIT")
                return self._to_task(row)
            except Exception:
                self._connection.execute("ROLLBACK")
                raise

    def get_task(self, task_id: str) -> Task | None:
        with self._lock:
            row = self._connection.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
            return self._to_task(row) if row else None

    def transition(
        self, task_id: str, expected: TaskStatus, target: TaskStatus, *,
        result: dict[str, Any] | None = None, failure_code: str | None = None
    ) -> Task:
        allowed = {
            TaskStatus.QUEUED: {TaskStatus.RUNNING, TaskStatus.CANCELLED},
            TaskStatus.RUNNING: {
                TaskStatus.WAITING_FOR_HUMAN, TaskStatus.COMPLETED,
                TaskStatus.FAILED, TaskStatus.CANCELLED,
            },
            TaskStatus.WAITING_FOR_HUMAN: {TaskStatus.QUEUED, TaskStatus.CANCELLED},
        }
        if target not in allowed.get(expected, set()):
            raise ValueError(f"invalid task transition: {expected} -> {target}")
        result_json = json.dumps(result, ensure_ascii=False, separators=(",", ":")) if result is not None else None
        if result_json is not None and len(result_json.encode("utf-8")) > MAX_REPORT_CHARS * 4:
            raise ValueError("task result exceeds the storage limit")
        now = int(time.time() * 1000)
        with self._lock:
            self._connection.execute("BEGIN IMMEDIATE")
            try:
                cursor = self._connection.execute(
                    """UPDATE tasks SET status = ?, updated_at = ?,
                    result_json = COALESCE(?, result_json), failure_code = ?
                    WHERE id = ? AND status = ?""",
                    (target.value, now, result_json, failure_code, task_id, expected.value),
                )
                if cursor.rowcount != 1:
                    raise RuntimeError("task_missing_or_state_changed")
                self._append_event_locked(
                    task_id, "task." + target.value,
                    {"failure_code": failure_code} if failure_code else {}, now
                )
                row = self._connection.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
                self._connection.execute("COMMIT")
                return self._to_task(row)
            except Exception:
                self._connection.execute("ROLLBACK")
                raise

    def increment_attempt(self, task_id: str) -> int:
        now = int(time.time() * 1000)
        with self._lock:
            cursor = self._connection.execute(
                """UPDATE tasks SET attempt = attempt + 1, updated_at = ?
                WHERE id = ? AND attempt < max_attempts AND status = ?""",
                (now, task_id, TaskStatus.RUNNING.value),
            )
            if cursor.rowcount != 1:
                raise RuntimeError("task_attempt_budget_exhausted")
            row = self._connection.execute("SELECT attempt FROM tasks WHERE id = ?", (task_id,)).fetchone()
            return int(row["attempt"])

    def recover_interrupted(self) -> int:
        """Requeue tasks left running by a process crash; no external effect is replayed here."""
        now = int(time.time() * 1000)
        with self._lock:
            self._connection.execute("BEGIN IMMEDIATE")
            try:
                rows = self._connection.execute(
                    "SELECT id FROM tasks WHERE status = ?", (TaskStatus.RUNNING.value,)
                ).fetchall()
                for row in rows:
                    self._connection.execute(
                        "UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?",
                        (TaskStatus.QUEUED.value, now, row["id"]),
                    )
                    self._append_event_locked(row["id"], "task.recovered", {}, now)
                self._connection.execute("COMMIT")
                return len(rows)
            except Exception:
                self._connection.execute("ROLLBACK")
                raise

    def add_memory(
        self, content: str, *, source_type: str, approved: bool = False, expires_at: int | None = None
    ) -> str:
        if not isinstance(content, str) or not content.strip() or len(content) > MAX_MEMORY_CHARS:
            raise ValueError(f"memory content must contain 1..{MAX_MEMORY_CHARS} characters")
        if source_type not in {"owner_note", "agent_report", "approved_document"}:
            raise ValueError("unsupported memory source_type")
        if expires_at is not None and expires_at <= int(time.time() * 1000):
            raise ValueError("expires_at must be in the future")
        memory_id = str(uuid.uuid4())
        digest = self._digest(content)
        with self._lock:
            self._connection.execute(
                """INSERT INTO memories
                (id, content, source_type, source_digest, approved, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (memory_id, content.strip(), source_type, digest, int(approved),
                 int(time.time() * 1000), expires_at),
            )
        return memory_id

    def approve_memory(self, memory_id: str) -> bool:
        with self._lock:
            cursor = self._connection.execute(
                "UPDATE memories SET approved = 1 WHERE id = ? AND archived_at IS NULL",
                (memory_id,),
            )
            return cursor.rowcount == 1

    def archive_memory(self, memory_id: str) -> bool:
        now = int(time.time() * 1000)
        with self._lock:
            cursor = self._connection.execute(
                "UPDATE memories SET archived_at = ? WHERE id = ? AND archived_at IS NULL",
                (now, memory_id),
            )
            return cursor.rowcount == 1

    def search_memories(self, query: str, *, limit: int = 8) -> list[dict[str, Any]]:
        if not isinstance(query, str) or not 1 <= len(query.strip()) <= 120:
            raise ValueError("memory query must contain 1..120 characters")
        if isinstance(limit, bool) or not 1 <= limit <= 20:
            raise ValueError("memory limit must be between 1 and 20")
        now = int(time.time() * 1000)
        # Python casefold provides Unicode-aware matching, including Cyrillic.
        terms = [term for term in query.casefold().split() if len(term) >= 2][:8]
        if not terms:
            return []
        with self._lock:
            rows = self._connection.execute(
                """SELECT id, content, source_type, source_digest, created_at
                FROM memories WHERE approved = 1 AND archived_at IS NULL
                AND (expires_at IS NULL OR expires_at > ?)
                ORDER BY created_at DESC LIMIT 2000""",
                (now,),
            ).fetchall()
        ranked: list[tuple[int, int, dict[str, Any]]] = []
        for row in rows:
            item = dict(row)
            content_folded = item["content"].casefold()
            score = sum(content_folded.count(term) for term in terms)
            if score:
                ranked.append((score, item["created_at"], item))
        ranked.sort(key=lambda entry: (entry[0], entry[1]), reverse=True)
        return [entry[2] for entry in ranked[:limit]]

    def _append_event_locked(self, task_id: str, event_type: str, payload: dict[str, Any], now: int) -> None:
        self._connection.execute(
            "INSERT INTO task_events (id, task_id, event_type, payload_json, occurred_at) VALUES (?, ?, ?, ?, ?)",
            (str(uuid.uuid4()), task_id, event_type,
             json.dumps(payload, ensure_ascii=False, separators=(",", ":")), now),
        )

    @staticmethod
    def _digest(value: str) -> str:
        return hashlib.sha256(value.encode("utf-8")).hexdigest()

    @staticmethod
    def _to_task(row: sqlite3.Row) -> Task:
        return Task(
            id=row["id"], objective=row["objective"], status=TaskStatus(row["status"]),
            created_at=row["created_at"], updated_at=row["updated_at"],
            attempt=row["attempt"], max_attempts=row["max_attempts"],
            result_json=row["result_json"], failure_code=row["failure_code"],
        )


class AgentRuntime:
    """Runs workers with bounded concurrency, timeout and validated report sizes."""

    def __init__(self, workers: list[AgentWorker], *, max_concurrency: int = 1, timeout_seconds: float = 90) -> None:
        if isinstance(max_concurrency, bool) or not isinstance(max_concurrency, int) or not 1 <= max_concurrency <= 2:
            raise ValueError("max_concurrency must be 1 or 2 on the initial resource profile")
        if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, (int, float)) or not 1 <= timeout_seconds <= 300:
            raise ValueError("timeout_seconds must be between 1 and 300")
        self._workers = {worker.agent_id: worker for worker in workers}
        if len(self._workers) != len(workers):
            raise ValueError("agent IDs must be unique")
        self._semaphore = asyncio.Semaphore(max_concurrency)
        self._timeout = timeout_seconds

    async def run(self, agent_id: str, objective: str, context: dict[str, Any]) -> AgentReport:
        worker = self._workers.get(agent_id)
        if worker is None:
            raise ValueError(f"agent_not_registered:{agent_id}")
        async with self._semaphore:
            report = await asyncio.wait_for(worker.run(objective, context), timeout=self._timeout)
        if report.agent_id != agent_id or report.status not in {"complete", "needs_input", "blocked", "failed"}:
            raise ValueError("worker_report_contract_violation")
        if not report.summary.strip() or len(report.summary) > MAX_REPORT_CHARS:
            raise ValueError("worker_report_size_or_content_invalid")
        if len(report.claims) > 40 or len(report.limitations) > 20:
            raise ValueError("worker_report_collection_limit_exceeded")
        return report


class Supervisor:
    """Runs independent BULL/BEAR analysis, then sends both reports to CRITIC."""

    def __init__(self, runtime: AgentRuntime) -> None:
        self._runtime = runtime

    async def deliberate(self, objective: str, evidence: dict[str, Any] | None = None) -> dict[str, Any]:
        evidence_snapshot = evidence or {}
        bull, bear = await asyncio.gather(
            self._runtime.run("bull", objective, {"evidence": evidence_snapshot, "stance": "support"}),
            self._runtime.run("bear", objective, {"evidence": evidence_snapshot, "stance": "challenge"}),
        )
        critic = await self._runtime.run(
            "critic", objective,
            {"evidence": evidence_snapshot, "bull": asdict(bull), "bear": asdict(bear)},
        )
        return {
            "protocol": "bull-bear-critic.v1",
            "evidence_digest": hashlib.sha256(
                json.dumps(evidence_snapshot, sort_keys=True, ensure_ascii=False).encode("utf-8")
            ).hexdigest(),
            "reports": {"bull": asdict(bull), "bear": asdict(bear), "critic": asdict(critic)},
            "execution_eligible": False,
            "exchange_order_sent": False,
        }


class TaskEngine:
    def __init__(self, store: TaskStore, supervisor: Supervisor) -> None:
        self._store = store
        self._supervisor = supervisor

    def submit(self, objective: str, *, idempotency_key: str | None = None) -> Task:
        return self._store.create_task(objective, idempotency_key=idempotency_key)

    async def execute(self, task_id: str, evidence: dict[str, Any] | None = None) -> Task:
        task = self._store.get_task(task_id)
        if task is None:
            raise KeyError("task_not_found")
        if task.status != TaskStatus.QUEUED:
            raise RuntimeError("task_not_queued")
        self._store.transition(task_id, TaskStatus.QUEUED, TaskStatus.RUNNING)
        try:
            self._store.increment_attempt(task_id)
            result = await self._supervisor.deliberate(task.objective, evidence)
            return self._store.transition(task_id, TaskStatus.RUNNING, TaskStatus.COMPLETED, result=result)
        except asyncio.CancelledError:
            self._store.transition(
                task_id, TaskStatus.RUNNING, TaskStatus.CANCELLED, failure_code="cancelled_by_owner"
            )
            raise
        except Exception as exc:
            code = type(exc).__name__.lower()[:80]
            return self._store.transition(
                task_id, TaskStatus.RUNNING, TaskStatus.FAILED, failure_code=code
            )


class MemoryEngine:
    def __init__(self, store: TaskStore) -> None:
        self._store = store

    def propose(self, content: str, *, source_type: str = "agent_report") -> str:
        """Agent-created memory is pending until explicitly approved by the owner."""
        return self._store.add_memory(content, source_type=source_type, approved=False)

    def save_owner_note(self, content: str) -> str:
        return self._store.add_memory(content, source_type="owner_note", approved=True)

    def approve(self, memory_id: str) -> bool:
        return self._store.approve_memory(memory_id)

    def archive(self, memory_id: str) -> bool:
        return self._store.archive_memory(memory_id)

    def retrieve(self, query: str, *, limit: int = 8) -> list[dict[str, Any]]:
        return self._store.search_memories(query, limit=limit)
