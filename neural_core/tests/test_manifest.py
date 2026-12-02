import tempfile
import unittest
from pathlib import Path

from neural_core.manifest import (
    build_training_manifest,
    save_training_manifest,
    verify_training_manifest,
)


class TrainingManifestTests(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        self.corpus = self.root / "corpus.txt"
        self.tokenizer = self.root / "tokenizer.json"
        self.manifest_path = self.root / "run.manifest.json"
        self.corpus.write_text("licensed sample training text\n", encoding="utf-8")
        self.tokenizer.write_text('{"format_version": 1}\n', encoding="utf-8")
        self.expected = build_training_manifest(
            corpus_path=self.corpus,
            tokenizer_path=self.tokenizer,
            model_config={"vocab_size": 300, "context_length": 8},
            seed=42,
            learning_rate=3e-4,
            batch_size=1,
            gradient_accumulation_steps=8,
            threads=2,
            validation_fraction=0.1,
            torch_version="2.x",
            device="cpu",
        )

    def tearDown(self) -> None:
        self.directory.cleanup()

    def test_manifest_round_trip(self) -> None:
        save_training_manifest(self.manifest_path, self.expected)
        verify_training_manifest(self.manifest_path, self.expected)

    def test_manifest_rejects_changed_run_parameters(self) -> None:
        save_training_manifest(self.manifest_path, self.expected)
        changed = dict(self.expected)
        changed["training"] = dict(self.expected["training"])
        changed["training"]["seed"] = 43
        with self.assertRaisesRegex(ValueError, "does not match"):
            verify_training_manifest(self.manifest_path, changed)

    def test_manifest_rejects_changed_corpus(self) -> None:
        save_training_manifest(self.manifest_path, self.expected)
        self.corpus.write_text("different corpus\n", encoding="utf-8")
        changed = build_training_manifest(
            corpus_path=self.corpus,
            tokenizer_path=self.tokenizer,
            model_config={"vocab_size": 300, "context_length": 8},
            seed=42,
            learning_rate=3e-4,
            batch_size=1,
            gradient_accumulation_steps=8,
            threads=2,
            validation_fraction=0.1,
            torch_version="2.x",
            device="cpu",
        )
        with self.assertRaisesRegex(ValueError, "does not match"):
            verify_training_manifest(self.manifest_path, changed)

    def test_resume_requires_existing_manifest(self) -> None:
        with self.assertRaises(FileNotFoundError):
            verify_training_manifest(self.manifest_path, self.expected)


if __name__ == "__main__":
    unittest.main()
