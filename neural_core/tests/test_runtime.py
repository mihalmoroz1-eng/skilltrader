from __future__ import annotations

import asyncio
import unittest

from neural_core.runtime import (
    AgentReport,
    AgentRuntime,
    MemoryEngine,
    PolicyDecision,
    PolicyEngine,
    Supervisor,
    TaskEngine,
    TaskStatus,
    TaskStore,
)


class MockWorker:
    def __init__(self, agent_id: str, summary: str) -> None:
        self.agent_id = agent_id
        self.summary = summary

    async def run(self, objective: str, context: dict) -> AgentReport:
        await asyncio.sleep(0)
        return AgentReport(
            agent_id=self.agent_id,
            status="complete",
            summary=self.summary,
            claims=(f"Reviewed: {objective[:80]}",),
        )


class FailingWorker:
    agent_id = "critic"

    async def run(self, objective: str, context: dict) -> AgentReport:
        raise RuntimeError("worker failed")


class TaskStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self.store = TaskStore(":memory:")

    def tearDown(self) -> None:
        self.store.close()

    def test_idempotent_task_creation(self) -> None:
        first = self.store.create_task("Review the architecture", idempotency_key="request-0001")
        second = self.store.create_task("Review the architecture", idempotency_key="request-0001")
        self.assertEqual(first.id, second.id)

    def test_idempotency_key_cannot_change_objective(self) -> None:
        self.store.create_task("First objective", idempotency_key="request-0002")
        with self.assertRaises(ValueError):
            self.store.create_task("Different objective", idempotency_key="request-0002")

    def test_invalid_transition_is_rejected(self) -> None:
        task = self.store.create_task("Validate state transitions")
        with self.assertRaises(ValueError):
            self.store.transition(task.id, TaskStatus.QUEUED, TaskStatus.COMPLETED)

    def test_interrupted_task_is_requeued(self) -> None:
        task = self.store.create_task("Recover after crash")
        self.store.transition(task.id, TaskStatus.QUEUED, TaskStatus.RUNNING)
        self.assertEqual(self.store.recover_interrupted(), 1)
        recovered = self.store.get_task(task.id)
        self.assertEqual(recovered.status, TaskStatus.QUEUED)

    def test_unapproved_memory_is_not_retrieved(self) -> None:
        memory = MemoryEngine(self.store)
        memory.propose("The owner prefers offline-first operation.")
        self.assertEqual(memory.retrieve("offline-first"), [])

    def test_owner_memory_is_retrievable(self) -> None:
        memory = MemoryEngine(self.store)
        memory.save_owner_note("The project must work without an internet connection.")
        results = memory.retrieve("internet connection")
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["source_type"], "owner_note")

    def test_agent_memory_requires_owner_approval(self) -> None:
        memory = MemoryEngine(self.store)
        memory_id = memory.propose("A candidate fact from an agent.")
        self.assertTrue(memory.approve(memory_id))
        self.assertEqual(len(memory.retrieve("candidate fact")), 1)
        self.assertTrue(memory.archive(memory_id))
        self.assertEqual(memory.retrieve("candidate fact"), [])

    def test_memory_search_supports_cyrillic_casefold(self) -> None:
        memory = MemoryEngine(self.store)
        memory.save_owner_note("Архитектура должна работать автономно без интернета.")
        self.assertEqual(len(memory.retrieve("АРХИТЕКТУРА")), 1)


class PolicyEngineTests(unittest.TestCase):
    def test_forbidden_actions_are_denied(self) -> None:
        result = PolicyEngine().evaluate("exchange.order", frozenset({"exchange.order"}))
        self.assertEqual(result.decision, PolicyDecision.DENY)

    def test_sensitive_action_requires_owner_approval(self) -> None:
        result = PolicyEngine().evaluate("model.download")
        self.assertEqual(result.decision, PolicyDecision.REQUIRE_APPROVAL)

    def test_unknown_capability_is_denied(self) -> None:
        result = PolicyEngine().evaluate("research.fetch")
        self.assertEqual(result.decision, PolicyDecision.DENY)

    def test_explicit_safe_capability_is_allowed(self) -> None:
        result = PolicyEngine().evaluate("research.read", frozenset({"research.read"}))
        self.assertEqual(result.decision, PolicyDecision.ALLOW)

    def test_unknown_action_is_denied_even_if_caller_grants_it(self) -> None:
        result = PolicyEngine().evaluate("arbitrary.execute", frozenset({"arbitrary.execute"}))
        self.assertEqual(result.decision, PolicyDecision.DENY)


class AgentOrchestrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_bull_bear_then_critic_pipeline(self) -> None:
        runtime = AgentRuntime([
            MockWorker("bull", "Supporting evidence"),
            MockWorker("bear", "Counter evidence"),
            MockWorker("critic", "Evidence checked; uncertainty remains"),
        ])
        result = await Supervisor(runtime).deliberate(
            "Evaluate the proposed architecture", {"source": "test-fixture"}
        )
        self.assertEqual(result["protocol"], "bull-bear-critic.v1")
        self.assertIn("bull", result["reports"])
        self.assertIn("bear", result["reports"])
        self.assertIn("critic", result["reports"])
        self.assertFalse(result["execution_eligible"])
        self.assertFalse(result["exchange_order_sent"])

    async def test_task_engine_persists_completed_result(self) -> None:
        store = TaskStore(":memory:")
        self.addCleanup(store.close)
        runtime = AgentRuntime([
            MockWorker("bull", "Pros"),
            MockWorker("bear", "Cons"),
            MockWorker("critic", "Checked"),
        ])
        engine = TaskEngine(store, Supervisor(runtime))
        task = engine.submit("Run a bounded agent review")
        completed = await engine.execute(task.id)
        self.assertEqual(completed.status, TaskStatus.COMPLETED)
        self.assertIsNotNone(completed.result_json)

    async def test_worker_failure_fails_task_closed(self) -> None:
        store = TaskStore(":memory:")
        self.addCleanup(store.close)
        runtime = AgentRuntime([
            MockWorker("bull", "Pros"),
            MockWorker("bear", "Cons"),
            FailingWorker(),
        ])
        engine = TaskEngine(store, Supervisor(runtime))
        task = engine.submit("Test failure handling")
        failed = await engine.execute(task.id)
        self.assertEqual(failed.status, TaskStatus.FAILED)
        self.assertEqual(failed.result_json, None)


if __name__ == "__main__":
    unittest.main()
