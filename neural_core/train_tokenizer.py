from __future__ import annotations

import argparse
from pathlib import Path

from .tokenizer import ByteBPETokenizer


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train a small SkillTrade byte-level BPE tokenizer.")
    parser.add_argument("--input", type=Path, required=True, help="UTF-8 text corpus")
    parser.add_argument("--output", type=Path, required=True, help="Tokenizer JSON output path")
    parser.add_argument("--vocab-size", type=int, default=8192)
    parser.add_argument("--min-frequency", type=int, default=2)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if not args.input.is_file():
        raise SystemExit(f"Input corpus does not exist or is not a file: {args.input}")
    if args.input.stat().st_size > 64 * 1024 * 1024:
        raise SystemExit("Corpus exceeds the 64 MiB safety limit for this initial trainer.")

    corpus = args.input.read_text(encoding="utf-8").splitlines()
    tokenizer = ByteBPETokenizer.train(
        corpus,
        vocab_size=args.vocab_size,
        min_frequency=args.min_frequency,
    )
    tokenizer.save(args.output)
    print(f"Tokenizer saved: {args.output}")
    print(f"Vocabulary size: {tokenizer.vocab_size}")
    print(f"Learned merges: {len(tokenizer.merges)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
