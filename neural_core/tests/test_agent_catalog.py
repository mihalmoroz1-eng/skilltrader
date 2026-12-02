from __future__ import annotations

import unittest

from neural_core.agent_catalog import (
    AGENT_CATALOG,
    AgentCatalog,
    AgentSpec,
    AgentStatus,
    RuntimeTarget,
)


class AgentCatalogTests(unittest.TestCase):
    def setUp(self) -> None:
        self.catalog = AgentCatalog()

    def test_catalog_contains_all_eight_product_roles(self) -> None:
        self.assertEqual(
            {spec.agent_id for spec in self.catalog.all()},
            {"market", "research", "bull", "bear", "strategy", "strategy_author", "risk", "critic"},
        )

    def test_only_currently_implemented_workers_are_marked_implemented(self) -> None:
        self.assertEqual(
            self.catalog.implemented_ids(),
            frozenset({"bull", "bear", "critic"}),
        )
        self.assertEqual(len(self.catalog.by_status(AgentStatus.PLANNED)), 5)

    def test_every_agent_is_read_only_and_has_declared_data_boundaries(self) -> None:
        for spec in self.catalog.all():
            self.assertFalse(spec.may_execute_actions)
            self.assertTrue(spec.allowed_data)
            self.assertGreaterEqual(spec.phase, 1)

    def test_desktop_only_strategy_agents_are_not_assigned_to_android(self) -> None:
        self.assertEqual(self.catalog.get("strategy").runtime, RuntimeTarget.DESKTOP)
        self.assertEqual(self.catalog.get("strategy_author").runtime, RuntimeTarget.DESKTOP)

    def test_duplicate_agent_ids_are_rejected(self) -> None:
        duplicate = AgentSpec(
            agent_id="bull",
            title="DUPLICATE",
            responsibility="Invalid duplicate",
            runtime=RuntimeTarget.SHARED,
            status=AgentStatus.PLANNED,
            phase=1,
            allowed_data=("research.public_read_only",),
        )
        with self.assertRaisesRegex(ValueError, "unique"):
            AgentCatalog(AGENT_CATALOG + (duplicate,))

    def test_action_capability_cannot_be_enabled_in_catalog(self) -> None:
        unsafe = AgentSpec(
            agent_id="unsafe",
            title="UNSAFE",
            responsibility="Must not execute",
            runtime=RuntimeTarget.DESKTOP,
            status=AgentStatus.PLANNED,
            phase=1,
            allowed_data=("research.public_read_only",),
            may_execute_actions=True,
        )
        with self.assertRaisesRegex(ValueError, "cannot execute"):
            AgentCatalog((unsafe,))


if __name__ == "__main__":
    unittest.main()
