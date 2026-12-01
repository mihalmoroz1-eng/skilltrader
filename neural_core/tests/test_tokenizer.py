import json
import tempfile
import unittest
from pathlib import Path

from neural_core.tokenizer import ByteBPETokenizer


class ByteBPETokenizerTests(unittest.TestCase):
    def test_round_trip_ascii_and_unicode(self) -> None:
        corpus = ["SkillTrade neural core", "Привет, мир!", "模型训练 🚀"] * 4
        tokenizer = ByteBPETokenizer.train(corpus, vocab_size=400, min_frequency=2)
        for text in corpus:
            self.assertEqual(tokenizer.decode(tokenizer.encode(text)), text)

    def test_training_is_deterministic(self) -> None:
        corpus = ["abcabcabc", "abcabc", "bcabc"] * 3
        first = ByteBPETokenizer.train(corpus, vocab_size=270)
        second = ByteBPETokenizer.train(corpus, vocab_size=270)
        self.assertEqual(first.merges, second.merges)

    def test_empty_corpus_rejected(self) -> None:
        with self.assertRaises(ValueError):
            ByteBPETokenizer.train(["", ""], vocab_size=300)

    def test_invalid_vocab_rejected(self) -> None:
        with self.assertRaises(ValueError):
            ByteBPETokenizer.train(["hello"], vocab_size=100)

    def test_save_load_round_trip(self) -> None:
        tokenizer = ByteBPETokenizer.train(["abababab", "abab"] * 3, vocab_size=270)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tokenizer.json"
            tokenizer.save(path)
            restored = ByteBPETokenizer.load(path)
            self.assertEqual(restored.merges, tokenizer.merges)
            self.assertEqual(restored.encode("abababab"), tokenizer.encode("abababab"))

    def test_corrupt_vocab_size_rejected(self) -> None:
        tokenizer = ByteBPETokenizer.train(["abababab"] * 3, vocab_size=270)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tokenizer.json"
            tokenizer.save(path)
            payload = json.loads(path.read_text(encoding="utf-8"))
            payload["vocab_size"] += 1
            path.write_text(json.dumps(payload), encoding="utf-8")
            with self.assertRaises(ValueError):
                ByteBPETokenizer.load(path)

    def test_decode_can_replace_invalid_generated_utf8(self) -> None:
        tokenizer = ByteBPETokenizer(merges=[])
        self.assertEqual(tokenizer.decode([0xFF], errors="replace"), "\uFFFD")
        with self.assertRaises(ValueError):
            tokenizer.decode([0xFF], errors="unsupported")

    def test_unknown_token_rejected(self) -> None:
        tokenizer = ByteBPETokenizer.train(["hello"] * 3, vocab_size=270)
        with self.assertRaises(ValueError):
            tokenizer.decode([tokenizer.vocab_size])


if __name__ == "__main__":
    unittest.main()
