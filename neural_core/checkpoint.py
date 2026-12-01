from __future__ import annotations

import os
import tempfile
from pathlib import Path
from typing import Any

import torch

from .config import ModelConfig
from .model import SkillTradeTransformer

CHECKPOINT_VERSION = 2


def save_checkpoint(
    path: str | Path,
    model: SkillTradeTransformer,
    optimizer: torch.optim.Optimizer,
    *,
    step: int,
    best_loss: float,
    tokenizer_path: str,
    tokenizer_sha256: str,
    corpus_sha256: str,
) -> None:
    if step < 0:
        raise ValueError("step cannot be negative")
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    payload: dict[str, Any] = {
        "format_version": CHECKPOINT_VERSION,
        "model_config": model.config.to_dict(),
        "model_state": model.state_dict(),
        "optimizer_state": optimizer.state_dict(),
        "step": step,
        "best_loss": best_loss,
        "tokenizer_path": tokenizer_path,
        "tokenizer_sha256": tokenizer_sha256,
        "corpus_sha256": corpus_sha256,
        "torch_rng_state": torch.get_rng_state(),
    }
    if torch.cuda.is_available():
        payload["cuda_rng_state_all"] = torch.cuda.get_rng_state_all()

    descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{destination.name}.", suffix=".tmp", dir=destination.parent
    )
    os.close(descriptor)
    temporary_path = Path(temporary_name)
    try:
        torch.save(payload, temporary_path)
        os.replace(temporary_path, destination)
    finally:
        temporary_path.unlink(missing_ok=True)


def load_checkpoint(
    path: str | Path,
    *,
    device: torch.device,
    tokenizer_sha256: str,
    corpus_sha256: str,
) -> tuple[SkillTradeTransformer, torch.optim.Optimizer, int, float, str]:
    checkpoint_path = Path(path)
    if not checkpoint_path.is_file():
        raise FileNotFoundError(checkpoint_path)
    payload = torch.load(checkpoint_path, map_location=device, weights_only=True)
    if not isinstance(payload, dict) or payload.get("format_version") != CHECKPOINT_VERSION:
        raise ValueError("unsupported or invalid checkpoint format")
    if payload.get("tokenizer_sha256") != tokenizer_sha256:
        raise ValueError("checkpoint tokenizer fingerprint does not match the selected tokenizer")
    if payload.get("corpus_sha256") != corpus_sha256:
        raise ValueError("checkpoint corpus fingerprint does not match the selected corpus")

    config = ModelConfig.from_dict(payload["model_config"])
    model = SkillTradeTransformer(config).to(device)
    model.load_state_dict(payload["model_state"], strict=True)
    optimizer = torch.optim.AdamW(model.parameters(), lr=3e-4)
    optimizer.load_state_dict(payload["optimizer_state"])
    torch.set_rng_state(payload["torch_rng_state"].cpu())
    if torch.cuda.is_available() and "cuda_rng_state_all" in payload:
        torch.cuda.set_rng_state_all(payload["cuda_rng_state_all"])
    return (
        model,
        optimizer,
        int(payload["step"]),
        float(payload["best_loss"]),
        str(payload["tokenizer_path"]),
    )
