from __future__ import annotations

import hashlib
import json
import os
import tempfile
from pathlib import Path
from typing import Any


MANIFEST_VERSION = 1


def sha256_file(path: str | Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def build_training_manifest(
    *,
    corpus_path: str | Path,
    tokenizer_path: str | Path,
    model_config: dict[str, Any],
    seed: int,
    learning_rate: float,
    batch_size: int,
    gradient_accumulation_steps: int,
    threads: int,
    validation_fraction: float,
    torch_version: str,
    device: str,
) -> dict[str, Any]:
    return {
        "format_version": MANIFEST_VERSION,
        "inputs": {
            "corpus_sha256": sha256_file(corpus_path),
            "tokenizer_sha256": sha256_file(tokenizer_path),
        },
        "model": model_config,
        "training": {
            "seed": seed,
            "learning_rate": learning_rate,
            "micro_batch_size": batch_size,
            "gradient_accumulation_steps": gradient_accumulation_steps,
            "effective_batch_size": batch_size * gradient_accumulation_steps,
            "threads": threads,
            "validation_fraction": validation_fraction,
        },
        "runtime": {
            "torch_version": torch_version,
            "device": device,
        },
    }


def save_training_manifest(path: str | Path, manifest: dict[str, Any]) -> None:
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{destination.name}.", suffix=".tmp", dir=destination.parent
    )
    os.close(descriptor)
    temporary_path = Path(temporary_name)
    try:
        temporary_path.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
        os.replace(temporary_path, destination)
    finally:
        temporary_path.unlink(missing_ok=True)


def verify_training_manifest(path: str | Path, expected: dict[str, Any]) -> None:
    manifest_path = Path(path)
    if not manifest_path.is_file():
        raise FileNotFoundError(
            f"training manifest is missing: {manifest_path}; refusing an unverifiable resume"
        )
    try:
        actual = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError("training manifest is unreadable or invalid JSON") from error
    if actual != expected:
        raise ValueError(
            "training manifest does not match the requested run; "
            "check corpus, tokenizer, model and training settings"
        )
