import unittest

from neural_core.config import ModelConfig


class ModelConfigTests(unittest.TestCase):
    def test_default_configuration_is_small_and_valid(self) -> None:
        config = ModelConfig()
        self.assertEqual(config.d_model, 128)
        self.assertEqual(config.num_layers, 4)
        self.assertEqual(config.num_heads, 4)
        self.assertEqual(config.context_length, 256)

    def test_config_round_trip(self) -> None:
        config = ModelConfig(d_model=64, num_heads=4, context_length=128, max_sequence_length=128)
        self.assertEqual(ModelConfig.from_dict(config.to_dict()), config)

    def test_invalid_attention_dimensions_rejected(self) -> None:
        with self.assertRaises(ValueError):
            ModelConfig(d_model=127, num_heads=4)

    def test_unknown_config_field_rejected(self) -> None:
        with self.assertRaises(ValueError):
            ModelConfig.from_dict({"vocab_size": 512, "surprise": True})


try:
    import torch
    from neural_core.model import SkillTradeTransformer
except ImportError:
    torch = None
    SkillTradeTransformer = None


@unittest.skipIf(torch is None, "PyTorch is not installed in this test environment")
class TransformerModelTests(unittest.TestCase):
    def test_forward_shape(self) -> None:
        config = ModelConfig(vocab_size=300, context_length=16, max_sequence_length=16,
                             d_model=32, num_layers=2, num_heads=4, dropout=0.0)
        model = SkillTradeTransformer(config)
        logits = model(torch.randint(0, 300, (2, 12)))
        self.assertEqual(tuple(logits.shape), (2, 12, 300))

    def test_causal_attention_prevents_future_token_leakage(self) -> None:
        torch.manual_seed(7)
        config = ModelConfig(vocab_size=300, context_length=8, max_sequence_length=8,
                             d_model=32, num_layers=2, num_heads=4, dropout=0.0)
        model = SkillTradeTransformer(config).eval()
        first = torch.tensor([[1, 2, 3, 4]])
        changed_future = torch.tensor([[1, 2, 9, 8]])
        with torch.no_grad():
            first_logits = model(first)
            changed_logits = model(changed_future)
        self.assertTrue(torch.allclose(first_logits[:, :2], changed_logits[:, :2], atol=1e-6))

    def test_generate_respects_requested_token_count(self) -> None:
        config = ModelConfig(vocab_size=300, context_length=8, max_sequence_length=8,
                             d_model=32, num_layers=1, num_heads=4, dropout=0.0)
        model = SkillTradeTransformer(config)
        generated = model.generate(torch.tensor([[1, 2]]), max_new_tokens=3, top_k=5)
        self.assertEqual(tuple(generated.shape), (1, 5))


if __name__ == "__main__":
    unittest.main()
