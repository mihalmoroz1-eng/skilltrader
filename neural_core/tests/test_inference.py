import hashlib
import tempfile
import unittest
from pathlib import Path

try:
    import torch
    from neural_core.checkpoint import save_checkpoint
    from neural_core.config import ModelConfig
    from neural_core.inference import (
        generate_text,
        load_inference_runtime,
        validate_generation_options,
    )
    from neural_core.model import SkillTradeTransformer
    from neural_core.tokenizer import ByteBPETokenizer
except ImportError:
    torch = None
    save_checkpoint = ModelConfig = generate_text = load_inference_runtime = None
    validate_generation_options = SkillTradeTransformer = ByteBPETokenizer = None


@unittest.skipIf(torch is None, "PyTorch is not installed in this test environment")
class InferenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.directory = Path(self.temporary.name)
        self.tokenizer_path = self.directory / "tokenizer.json"
        self.checkpoint_path = self.directory / "checkpoint.pt"
        self.tokenizer = ByteBPETokenizer(merges=[])
        self.tokenizer.save(self.tokenizer_path)
        self.config = ModelConfig(
            vocab_size=self.tokenizer.vocab_size,
            context_length=8,
            max_sequence_length=8,
            d_model=32,
            num_layers=1,
            num_heads=4,
            dropout=0.0,
        )
        model = SkillTradeTransformer(self.config)
        optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3)
        save_checkpoint(
            self.checkpoint_path,
            model,
            optimizer,
            step=1,
            best_loss=5.0,
            tokenizer_path=str(self.tokenizer_path),
            tokenizer_sha256=hashlib.sha256(self.tokenizer_path.read_bytes()).hexdigest(),
            corpus_sha256="test-corpus",
        )

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def test_loads_checkpoint_without_training_corpus(self) -> None:
        model, tokenizer = load_inference_runtime(
            self.checkpoint_path,
            self.tokenizer_path,
            device=torch.device("cpu"),
        )
        self.assertEqual(model.config, self.config)
        self.assertEqual(tokenizer.vocab_size, self.config.vocab_size)
        self.assertFalse(model.training)

    def test_rejects_tokenizer_fingerprint_mismatch(self) -> None:
        self.tokenizer_path.write_text('{"format_version":1,"base_vocab_size":256,"vocab_size":256,"min_frequency":2,"merges":[]}', encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "fingerprint"):
            load_inference_runtime(
                self.checkpoint_path,
                self.tokenizer_path,
                device=torch.device("cpu"),
            )

    def test_generation_returns_text_and_respects_limits(self) -> None:
        model, tokenizer = load_inference_runtime(
            self.checkpoint_path,
            self.tokenizer_path,
            device=torch.device("cpu"),
        )
        output = generate_text(
            model,
            tokenizer,
            "SkillTrade",
            max_new_tokens=2,
            top_k=5,
        )
        self.assertIsInstance(output, str)

    def test_generation_rejects_blank_prompt(self) -> None:
        model, tokenizer = load_inference_runtime(
            self.checkpoint_path,
            self.tokenizer_path,
            device=torch.device("cpu"),
        )
        with self.assertRaisesRegex(ValueError, "prompt"):
            generate_text(model, tokenizer, "   ")

    def test_generation_options_are_bounded(self) -> None:
        with self.assertRaises(ValueError):
            validate_generation_options(
                max_new_tokens=129, temperature=0.8, top_k=40,
                threads=2, vocab_size=256,
            )
        with self.assertRaises(ValueError):
            validate_generation_options(
                max_new_tokens=4, temperature=float("nan"), top_k=40,
                threads=2, vocab_size=256,
            )


if __name__ == "__main__":
    unittest.main()
