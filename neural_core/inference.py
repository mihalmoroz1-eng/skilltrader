from __future__ import annotations

import argparse
import hashlib
import math
from pathlib import Path

import torch

from .checkpoint import CHECKPOINT_VERSION
from .config import ModelConfig
from .model import SkillTradeTransformer
from .tokenizer import ByteBPETokenizer

MAX_CHECKPOINT_BYTES = 256 * 1024 * 1024
MAX_GENERATION_TOKENS = 128
MAX_TOP_K = 256


def select_device(requested: str) -> torch.device:
    if requested == "auto":
        return torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if requested == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA was requested but is not available in this PyTorch build.")
    return torch.device(requested)


def load_inference_runtime(
    checkpoint_path: str | Path,
    tokenizer_path: str | Path,
    *,
    device: torch.device,
) -> tuple[SkillTradeTransformer, ByteBPETokenizer]:
    checkpoint_file = Path(checkpoint_path)
    tokenizer_file = Path(tokenizer_path)
    if not checkpoint_file.is_file():
        raise FileNotFoundError(f"Checkpoint not found: {checkpoint_file}")
    if not tokenizer_file.is_file():
        raise FileNotFoundError(f"Tokenizer not found: {tokenizer_file}")
    if checkpoint_file.stat().st_size > MAX_CHECKPOINT_BYTES:
        raise ValueError("Checkpoint exceeds the 256 MiB inference safety limit.")

    tokenizer_bytes = tokenizer_file.read_bytes()
    tokenizer_hash = hashlib.sha256(tokenizer_bytes).hexdigest()
    tokenizer = ByteBPETokenizer.load(tokenizer_file)
    payload = torch.load(checkpoint_file, map_location=device, weights_only=True)

    if not isinstance(payload, dict) or payload.get("format_version") != CHECKPOINT_VERSION:
        raise ValueError("Unsupported or invalid neural-core checkpoint.")
    if payload.get("tokenizer_sha256") != tokenizer_hash:
        raise ValueError("Checkpoint tokenizer fingerprint does not match the selected tokenizer.")

    config = ModelConfig.from_dict(payload.get("model_config"))
    if config.vocab_size != tokenizer.vocab_size:
        raise ValueError("Checkpoint vocabulary size does not match the selected tokenizer.")
    model_state = payload.get("model_state")
    if not isinstance(model_state, dict):
        raise ValueError("Checkpoint model state is missing or invalid.")

    model = SkillTradeTransformer(config).to(device)
    model.load_state_dict(model_state, strict=True)
    model.eval()
    return model, tokenizer


def validate_generation_options(
    *,
    max_new_tokens: int,
    temperature: float,
    top_k: int,
    threads: int,
    vocab_size: int,
) -> None:
    if isinstance(max_new_tokens, bool) or not isinstance(max_new_tokens, int) or not 0 <= max_new_tokens <= MAX_GENERATION_TOKENS:
        raise ValueError(f"max_new_tokens must be an integer between 0 and {MAX_GENERATION_TOKENS}")
    if isinstance(temperature, bool) or not isinstance(temperature, (int, float)) or not math.isfinite(temperature) or not 0.05 <= temperature <= 2.0:
        raise ValueError("temperature must be finite and between 0.05 and 2.0")
    if isinstance(top_k, bool) or not isinstance(top_k, int) or not 1 <= top_k <= min(MAX_TOP_K, vocab_size):
        raise ValueError(f"top_k must be an integer between 1 and {min(MAX_TOP_K, vocab_size)}")
    if isinstance(threads, bool) or not isinstance(threads, int) or not 1 <= threads <= 4:
        raise ValueError("threads must be an integer between 1 and 4")


def generate_text(
    model: SkillTradeTransformer,
    tokenizer: ByteBPETokenizer,
    prompt: str,
    *,
    max_new_tokens: int = 64,
    temperature: float = 0.8,
    top_k: int = 40,
) -> str:
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("prompt must contain non-whitespace text")
    validate_generation_options(
        max_new_tokens=max_new_tokens,
        temperature=temperature,
        top_k=top_k,
        threads=1,
        vocab_size=tokenizer.vocab_size,
    )
    prompt_tokens = tokenizer.encode(prompt)
    input_ids = torch.tensor([prompt_tokens], dtype=torch.long, device=next(model.parameters()).device)
    generated = model.generate(
        input_ids,
        max_new_tokens=max_new_tokens,
        temperature=temperature,
        top_k=top_k,
    )
    continuation = generated[0, len(prompt_tokens):].tolist()
    return tokenizer.decode(continuation, errors="replace")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run local SkillTrade Neural Core inference.")
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--tokenizer", type=Path, required=True)
    parser.add_argument("--prompt", required=True)
    parser.add_argument("--max-new-tokens", type=int, default=64)
    parser.add_argument("--temperature", type=float, default=0.8)
    parser.add_argument("--top-k", type=int, default=40)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--device", choices=("auto", "cpu", "cuda"), default="auto")
    parser.add_argument("--seed", type=int, default=42)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        validate_generation_options(
            max_new_tokens=args.max_new_tokens,
            temperature=args.temperature,
            top_k=args.top_k,
            threads=args.threads,
            vocab_size=ByteBPETokenizer.BASE_VOCAB_SIZE,
        )
        device = select_device(args.device)
        torch.set_num_threads(args.threads)
        torch.manual_seed(args.seed)
        model, tokenizer = load_inference_runtime(
            args.checkpoint, args.tokenizer, device=device
        )
        output = generate_text(
            model,
            tokenizer,
            args.prompt,
            max_new_tokens=args.max_new_tokens,
            temperature=args.temperature,
            top_k=args.top_k,
        )
    except (OSError, RuntimeError, TypeError, ValueError) as exc:
        raise SystemExit(f"Inference failed: {exc}") from exc

    print(output, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
