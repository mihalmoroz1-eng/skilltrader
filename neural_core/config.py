from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


@dataclass(frozen=True, slots=True)
class ModelConfig:
    vocab_size: int = 8_192
    context_length: int = 256
    d_model: int = 128
    num_layers: int = 4
    num_heads: int = 4
    dropout: float = 0.1
    max_sequence_length: int = 256

    def __post_init__(self) -> None:
        integer_fields = (
            "vocab_size", "context_length", "d_model",
            "num_layers", "num_heads", "max_sequence_length",
        )
        for name in integer_fields:
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
                raise ValueError(f"{name} must be a positive integer")
        if self.vocab_size < 256:
            raise ValueError("vocab_size must be at least 256 for byte tokenization")
        if self.d_model % self.num_heads:
            raise ValueError("d_model must be divisible by num_heads")
        if self.context_length > self.max_sequence_length:
            raise ValueError("context_length cannot exceed max_sequence_length")
        if not 0.0 <= self.dropout < 1.0:
            raise ValueError("dropout must be in [0, 1)")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, value: dict[str, Any]) -> "ModelConfig":
        if not isinstance(value, dict):
            raise TypeError("model config must be a dictionary")
        allowed = set(cls.__dataclass_fields__)
        unknown = set(value) - allowed
        if unknown:
            raise ValueError(f"unknown model config fields: {', '.join(sorted(unknown))}")
        return cls(**value)
