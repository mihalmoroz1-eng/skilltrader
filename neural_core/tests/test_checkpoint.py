import tempfile
import unittest
from pathlib import Path

try:
    import torch
    from neural_core.checkpoint import load_checkpoint, save_checkpoint
    from neural_core.config import ModelConfig
    from neural_core.model import SkillTradeTransformer
except ImportError:
    torch = None
    load_checkpoint = save_checkpoint = ModelConfig = SkillTradeTransformer = None


@unittest.skipIf(torch is None, "PyTorch is not installed in this test environment")
class CheckpointTests(unittest.TestCase):
    def setUp(self) -> None:
        self.config = ModelConfig(
            vocab_size=300, context_length=8, max_sequence_length=8,
            d_model=32, num_layers=1, num_heads=4, dropout=0.0,
        )
        self.model = SkillTradeTransformer(self.config)
        self.optimizer = torch.optim.AdamW(self.model.parameters(), lr=1e-3)

    def test_checkpoint_round_trip(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "checkpoint.pt"
            save_checkpoint(
                path, self.model, self.optimizer, step=12, best_loss=2.5,
                tokenizer_path="tokenizer.json", tokenizer_sha256="tokenizer-hash",
                corpus_sha256="corpus-hash",
            )
            model, optimizer, step, best_loss, tokenizer_path = load_checkpoint(
                path, device=torch.device("cpu"),
                tokenizer_sha256="tokenizer-hash", corpus_sha256="corpus-hash",
            )
            self.assertEqual(model.config, self.config)
            self.assertEqual(step, 12)
            self.assertEqual(best_loss, 2.5)
            self.assertEqual(tokenizer_path, "tokenizer.json")
            self.assertTrue(optimizer.state_dict()["param_groups"])

    def test_checkpoint_rejects_changed_corpus(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "checkpoint.pt"
            save_checkpoint(
                path, self.model, self.optimizer, step=1, best_loss=3.0,
                tokenizer_path="tokenizer.json", tokenizer_sha256="tokenizer-hash",
                corpus_sha256="original-corpus",
            )
            with self.assertRaisesRegex(ValueError, "corpus fingerprint"):
                load_checkpoint(
                    path, device=torch.device("cpu"),
                    tokenizer_sha256="tokenizer-hash", corpus_sha256="changed-corpus",
                )

    def test_checkpoint_rejects_changed_tokenizer(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "checkpoint.pt"
            save_checkpoint(
                path, self.model, self.optimizer, step=1, best_loss=3.0,
                tokenizer_path="tokenizer.json", tokenizer_sha256="original-tokenizer",
                corpus_sha256="corpus-hash",
            )
            with self.assertRaisesRegex(ValueError, "tokenizer fingerprint"):
                load_checkpoint(
                    path, device=torch.device("cpu"),
                    tokenizer_sha256="changed-tokenizer", corpus_sha256="corpus-hash",
                )


if __name__ == "__main__":
    unittest.main()
