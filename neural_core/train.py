from __future__ import annotations

import argparse
import math
import random
from pathlib import Path

import torch
import torch.nn.functional as F

from .checkpoint import load_checkpoint, save_checkpoint
from .config import ModelConfig
from .model import SkillTradeTransformer
from .tokenizer import ByteBPETokenizer


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train the compact SkillTrade decoder-only Transformer.")
    parser.add_argument("--corpus", type=Path, required=True)
    parser.add_argument("--tokenizer", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("artifacts/neural-core.pt"))
    parser.add_argument("--steps", type=int, default=1000)
    parser.add_argument("--batch-size", type=int, default=1)
    parser.add_argument("--learning-rate", type=float, default=3e-4)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--context-length", type=int, default=256)
    parser.add_argument("--d-model", type=int, default=128)
    parser.add_argument("--layers", type=int, default=4)
    parser.add_argument("--heads", type=int, default=4)
    return parser.parse_args()


def validate_args(args: argparse.Namespace) -> None:
    if args.steps < 1 or args.batch_size < 1 or args.threads < 1:
        raise ValueError("steps, batch-size and threads must be positive")
    if not math.isfinite(args.learning_rate) or args.learning_rate <= 0:
        raise ValueError("learning-rate must be finite and positive")
    if args.corpus.stat().st_size > 64 * 1024 * 1024:
        raise ValueError("corpus exceeds the 64 MiB safety limit")


def make_batch(
    tokens: torch.Tensor, batch_size: int, context_length: int, device: torch.device
) -> tuple[torch.Tensor, torch.Tensor]:
    max_start = tokens.numel() - context_length - 1
    if max_start < 0:
        raise ValueError("encoded corpus must contain at least context_length + 1 tokens")
    starts = torch.randint(0, max_start + 1, (batch_size,))
    inputs = torch.stack([tokens[start:start + context_length] for start in starts])
    targets = torch.stack([tokens[start + 1:start + context_length + 1] for start in starts])
    return inputs.to(device), targets.to(device)


def main() -> int:
    args = parse_args()
    if not args.corpus.is_file() or not args.tokenizer.is_file():
        raise SystemExit("Corpus and tokenizer must both exist as files.")
    validate_args(args)
    random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.set_num_threads(args.threads)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    tokenizer = ByteBPETokenizer.load(args.tokenizer)
    if tokenizer.vocab_size < 256:
        raise SystemExit("Tokenizer vocabulary is invalid.")
    text = args.corpus.read_text(encoding="utf-8")
    encoded = tokenizer.encode(text)
    if len(encoded) > 8_000_000:
        raise SystemExit("Encoded corpus exceeds the 8-million-token safety limit.")
    tokens = torch.tensor(encoded, dtype=torch.long)
    config = ModelConfig(
        vocab_size=tokenizer.vocab_size,
        context_length=args.context_length,
        max_sequence_length=args.context_length,
        d_model=args.d_model,
        num_layers=args.layers,
        num_heads=args.heads,
    )

    if args.resume:
        model, optimizer, start_step, best_loss, saved_tokenizer = load_checkpoint(
            args.output, device=device
        )
        if saved_tokenizer != str(args.tokenizer):
            raise SystemExit("Checkpoint tokenizer path differs from the selected tokenizer.")
        if model.config != config:
            raise SystemExit("Checkpoint model configuration differs from the requested configuration.")
    else:
        model = SkillTradeTransformer(config).to(device)
        optimizer = torch.optim.AdamW(model.parameters(), lr=args.learning_rate)
        start_step, best_loss = 0, float("inf")

    model.train()
    for step in range(start_step, start_step + args.steps):
        inputs, targets = make_batch(tokens, args.batch_size, config.context_length, device)
        optimizer.zero_grad(set_to_none=True)
        logits = model(inputs)
        loss = F.cross_entropy(logits.reshape(-1, config.vocab_size), targets.reshape(-1))
        if not torch.isfinite(loss):
            raise RuntimeError(f"non-finite loss at training step {step + 1}")
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
        optimizer.step()

        loss_value = float(loss.detach().cpu())
        best_loss = min(best_loss, loss_value)
        if (step + 1) % 10 == 0 or step == start_step:
            print(f"step={step + 1} loss={loss_value:.4f} best={best_loss:.4f}")

        if (step + 1) % 100 == 0 or step + 1 == start_step + args.steps:
            save_checkpoint(
                args.output, model, optimizer, step=step + 1,
                best_loss=best_loss, tokenizer_path=str(args.tokenizer),
            )

    print(f"Training complete on {device}. Checkpoint: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
