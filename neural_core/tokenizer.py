from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


@dataclass(slots=True)
class ByteBPETokenizer:
    """Small deterministic byte-level BPE tokenizer for SkillTrade experiments."""

    merges: list[tuple[int, int]]
    min_frequency: int = 2

    FORMAT_VERSION = 1
    BASE_VOCAB_SIZE = 256
    MAX_VOCAB_SIZE = 65_536

    def __post_init__(self) -> None:
        if isinstance(self.min_frequency, bool) or not 1 <= self.min_frequency <= 1_000_000:
            raise ValueError("min_frequency must be between 1 and 1,000,000")
        if len(self.merges) > self.MAX_VOCAB_SIZE - self.BASE_VOCAB_SIZE:
            raise ValueError("merge table exceeds the supported vocabulary size")
        next_token_id = self.BASE_VOCAB_SIZE
        for pair in self.merges:
            if not isinstance(pair, tuple) or len(pair) != 2:
                raise ValueError("each merge must be a pair of token IDs")
            left, right = pair
            if (
                isinstance(left, bool) or isinstance(right, bool)
                or not isinstance(left, int) or not isinstance(right, int)
                or not 0 <= left < next_token_id or not 0 <= right < next_token_id
            ):
                raise ValueError("each merge must reference previously defined tokens")
            next_token_id += 1

    @property
    def vocab_size(self) -> int:
        return self.BASE_VOCAB_SIZE + len(self.merges)

    @classmethod
    def train(
        cls,
        texts: Iterable[str],
        vocab_size: int = 8_192,
        min_frequency: int = 2,
    ) -> "ByteBPETokenizer":
        if isinstance(vocab_size, bool) or not cls.BASE_VOCAB_SIZE <= vocab_size <= cls.MAX_VOCAB_SIZE:
            raise ValueError(f"vocab_size must be between {cls.BASE_VOCAB_SIZE} and {cls.MAX_VOCAB_SIZE}")
        if isinstance(min_frequency, bool) or not 1 <= min_frequency <= 1_000_000:
            raise ValueError("min_frequency must be between 1 and 1,000,000")

        sequences: list[list[int]] = []
        for text in texts:
            if not isinstance(text, str):
                raise TypeError("all training examples must be strings")
            sequences.append(list(text.encode("utf-8")))
        if not sequences or not any(len(sequence) > 0 for sequence in sequences):
            raise ValueError("training corpus must contain at least one non-empty text")

        merges: list[tuple[int, int]] = []
        next_token_id = cls.BASE_VOCAB_SIZE
        while next_token_id < vocab_size:
            pair_counts: dict[tuple[int, int], int] = {}
            for sequence in sequences:
                for pair in zip(sequence, sequence[1:]):
                    pair_counts[pair] = pair_counts.get(pair, 0) + 1
            if not pair_counts:
                break

            best_pair, frequency = min(pair_counts.items(), key=lambda item: (-item[1], item[0]))
            if frequency < min_frequency:
                break

            left, right = best_pair
            merged_sequences: list[list[int]] = []
            for sequence in sequences:
                merged: list[int] = []
                index = 0
                while index < len(sequence):
                    if index + 1 < len(sequence) and sequence[index] == left and sequence[index + 1] == right:
                        merged.append(next_token_id)
                        index += 2
                    else:
                        merged.append(sequence[index])
                        index += 1
                merged_sequences.append(merged)
            sequences = merged_sequences
            merges.append(best_pair)
            next_token_id += 1

        return cls(merges=merges, min_frequency=min_frequency)

    def encode(self, text: str) -> list[int]:
        if not isinstance(text, str):
            raise TypeError("text must be a string")
        tokens = list(text.encode("utf-8"))
        for merge_index, (left, right) in enumerate(self.merges):
            merged_id = self.BASE_VOCAB_SIZE + merge_index
            output: list[int] = []
            index = 0
            while index < len(tokens):
                if index + 1 < len(tokens) and tokens[index] == left and tokens[index + 1] == right:
                    output.append(merged_id)
                    index += 2
                else:
                    output.append(tokens[index])
                    index += 1
            tokens = output
        return tokens

    def decode(self, token_ids: Iterable[int], *, errors: str = "strict") -> str:
        if errors not in {"strict", "replace", "ignore"}:
            raise ValueError("errors must be strict, replace or ignore")
        token_bytes = [bytes([value]) for value in range(self.BASE_VOCAB_SIZE)]
        for left, right in self.merges:
            token_bytes.append(token_bytes[left] + token_bytes[right])

        output = bytearray()
        for token_id in token_ids:
            if isinstance(token_id, bool) or not isinstance(token_id, int):
                raise TypeError("token IDs must be integers")
            if not 0 <= token_id < len(token_bytes):
                raise ValueError(f"unknown token ID: {token_id}")
            output.extend(token_bytes[token_id])
        return output.decode("utf-8", errors=errors)

    def save(self, path: str | Path) -> None:
        destination = Path(path)
        destination.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "format_version": self.FORMAT_VERSION,
            "base_vocab_size": self.BASE_VOCAB_SIZE,
            "vocab_size": self.vocab_size,
            "min_frequency": self.min_frequency,
            "merges": [list(pair) for pair in self.merges],
        }
        destination.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    @classmethod
    def load(cls, path: str | Path) -> "ByteBPETokenizer":
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        if payload.get("format_version") != cls.FORMAT_VERSION:
            raise ValueError("unsupported tokenizer format version")
        if payload.get("base_vocab_size") != cls.BASE_VOCAB_SIZE:
            raise ValueError("incompatible base vocabulary")
        raw_merges = payload.get("merges")
        if not isinstance(raw_merges, list):
            raise ValueError("merges must be a list")
        merges: list[tuple[int, int]] = []
        for pair in raw_merges:
            if (
                not isinstance(pair, list) or len(pair) != 2
                or any(isinstance(value, bool) or not isinstance(value, int) for value in pair)
            ):
                raise ValueError("each merge must contain exactly two integer token IDs")
            merges.append((pair[0], pair[1]))
        tokenizer = cls(merges=merges, min_frequency=payload.get("min_frequency", 2))
        if payload.get("vocab_size") != tokenizer.vocab_size:
            raise ValueError("vocabulary size does not match merge table")
        return tokenizer
