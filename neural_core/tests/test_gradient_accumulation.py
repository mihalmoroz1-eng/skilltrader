import unittest

try:
    import torch
    from neural_core.config import ModelConfig
    from neural_core.model import SkillTradeTransformer
    from neural_core.train import train_optimizer_step
except ImportError:
    torch = None
    ModelConfig = SkillTradeTransformer = train_optimizer_step = None


@unittest.skipIf(torch is None, "PyTorch is not installed in this test environment")
class GradientAccumulationTests(unittest.TestCase):
    def setUp(self) -> None:
        torch.manual_seed(7)
        self.config = ModelConfig(
            vocab_size=300,
            context_length=8,
            max_sequence_length=8,
            d_model=32,
            num_layers=1,
            num_heads=4,
            dropout=0.0,
        )
        self.model = SkillTradeTransformer(self.config)
        self.optimizer = torch.optim.AdamW(self.model.parameters(), lr=1e-3)
        self.tokens = torch.randint(0, self.config.vocab_size, (128,))
        self.device = torch.device("cpu")

    def test_accumulated_step_updates_model_and_returns_finite_loss(self) -> None:
        before = self.model.token_embedding.weight.detach().clone()
        loss = train_optimizer_step(
            self.model,
            self.optimizer,
            self.tokens,
            batch_size=1,
            context_length=self.config.context_length,
            gradient_accumulation_steps=4,
            device=self.device,
        )
        self.assertTrue(torch.isfinite(torch.tensor(loss)))
        self.assertFalse(torch.equal(before, self.model.token_embedding.weight.detach()))

    def test_invalid_accumulation_count_is_rejected(self) -> None:
        for value in (0, 65, True, 1.5):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    train_optimizer_step(
                        self.model,
                        self.optimizer,
                        self.tokens,
                        batch_size=1,
                        context_length=self.config.context_length,
                        gradient_accumulation_steps=value,
                        device=self.device,
                    )


if __name__ == "__main__":
    unittest.main()
