from __future__ import annotations

import unittest
from unittest.mock import patch

from neural_core.model_router import build_local_router
from neural_core.ollama_provider import OllamaError


class FakeProvider:
    def __init__(self, model: str, *, fail: bool = False) -> None:
        self.model = model
        self.fail = fail

    async def achat(self, *, system: str, prompt: str) -> str:
        if self.fail:
            raise OllamaError("local model unavailable")
        return self.model


class LocalModelRoleRoutingTests(unittest.IsolatedAsyncioTestCase):
    async def test_critic_uses_dedicated_model_while_bull_and_bear_share_primary(self) -> None:
        def make_provider(settings):
            return FakeProvider(settings.model)

        with patch("neural_core.model_router.OllamaClient", side_effect=make_provider):
            router = build_local_router(
                primary_model="deepseek-r1:8b",
                critic_model="qwen3:8b",
            )

        self.assertEqual(
            await router.chat("bull", system="BULL", prompt="review"),
            "deepseek-r1:8b",
        )
        self.assertEqual(
            await router.chat("bear", system="BEAR", prompt="challenge"),
            "deepseek-r1:8b",
        )
        self.assertEqual(
            await router.chat("critic", system="CRITIC", prompt="verify"),
            "qwen3:8b",
        )

        self.assertEqual(
            router.health_snapshot(),
            {
                "critic:qwen3:8b": {"successes": 1, "failures": 0},
                "primary:deepseek-r1:8b": {"successes": 2, "failures": 0},
            },
        )

    async def test_dedicated_critic_failure_does_not_silently_reuse_primary(self) -> None:
        def make_provider(settings):
            return FakeProvider(settings.model, fail=settings.model == "qwen3:8b")

        with patch("neural_core.model_router.OllamaClient", side_effect=make_provider):
            router = build_local_router(
                primary_model="deepseek-r1:8b",
                fallback_model="qwen2.5:3b",
                critic_model="qwen3:8b",
            )

        with self.assertRaises(OllamaError):
            await router.chat("critic", system="CRITIC", prompt="verify")

        health = router.health_snapshot()
        self.assertEqual(health["critic:qwen3:8b"], {"successes": 0, "failures": 1})
        self.assertEqual(health["primary:deepseek-r1:8b"], {"successes": 0, "failures": 0})
        self.assertEqual(health["fallback:qwen2.5:3b"], {"successes": 0, "failures": 0})

    async def test_primary_fallback_remains_available_for_bull_and_bear(self) -> None:
        def make_provider(settings):
            return FakeProvider(settings.model, fail=settings.model == "deepseek-r1:8b")

        with patch("neural_core.model_router.OllamaClient", side_effect=make_provider):
            router = build_local_router(
                primary_model="deepseek-r1:8b",
                fallback_model="qwen2.5:3b",
                critic_model="qwen3:8b",
            )

        self.assertEqual(
            await router.chat("bull", system="BULL", prompt="review"),
            "qwen2.5:3b",
        )
        health = router.health_snapshot()
        self.assertEqual(health["primary:deepseek-r1:8b"], {"successes": 0, "failures": 1})
        self.assertEqual(health["fallback:qwen2.5:3b"], {"successes": 1, "failures": 0})

    async def test_critic_must_be_a_distinct_model(self) -> None:
        with self.assertRaisesRegex(ValueError, "must differ"):
            build_local_router(
                primary_model="deepseek-r1:8b",
                critic_model="deepseek-r1:8b",
            )


if __name__ == "__main__":
    unittest.main()
