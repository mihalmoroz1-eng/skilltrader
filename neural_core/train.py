from __future__ import annotations

import argparse
import hashlib
import math
import random
from pathlib import Path

import torch
import torch.nn.functional as F

from .checkpoint import load_checkpoint, save_checkpoint
from .config import ModelConfig
from .model import SkillTradeTransformer
from .manifest import build_training_manifest, save_training_manifest, verify_training_manifest
from .tokenizer import ByteBPETokenizer


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train the compact SkillTrade decoder-only Transformer.")
    parser.add_argument("--corpus", type=Path, required=True)
    parser.add_argument("--tokenizer", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("artifacts/neural-core.pt"))
    parser.add_argument("--steps", type=int, default=1000, help="Number of optimizer updates.")
    parser.add_argument("--batch-size", type=int, default=1, help="Micro-batch size.")
    parser.add_argument(
        "--gradient-accumulation-steps",
        type=int,
        default=8,
        help="Micro-batches per optimizer update; effective batch = batch-size × this value.",
    )
    parser.add_argument("--learning-rate", type=float, default=3e-4)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--context-length", type=int, default=256)
    parser.add_argument("--d-model", type=int, default=128)
    parser.add_argument("--layers", type=int, default=4)
    parser.add_argument("--heads", type=int, default=4)
    parser.add_argument("--validation-fraction", type=float, default=0.1)
    parser.add_argument("--eval-interval", type=int, default=100)
    parser.add_argument("--eval-batches", type=int, default=4)
    return parser.parse_args()


def validate_args(args: argparse.Namespace) -> None:
    if args.steps < 1 or args.batch_size < 1 or args.threads < 1:
        raise ValueError("steps, batch-size and threads must be positive")
    if (
        isinstance(args.gradient_accumulation_steps, bool)
        or not isinstance(args.gradient_accumulation_steps, int)
        or not 1 <= args.gradient_accumulation_steps <= 64
    ):
        raise ValueError("gradient-accumulation-steps must be between 1 and 64")
    if args.eval_interval < 1 or args.eval_batches < 1:
        raise ValueError("eval-interval and eval-batches must be positive")
    if not math.isfinite(args.learning_rate) or args.learning_rate <= 0:
        raise ValueError("learning-rate must be finite and positive")
    if not math.isfinite(args.validation_fraction) or not 0.01 <= args.validation_fraction <= 0.5:
        raise ValueError("validation-fraction must be between 0.01 and 0.5")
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


def train_optimizer_step(
    model: SkillTradeTransformer,
    optimizer: torch.optim.Optimizer,
    tokens: torch.Tensor,
    *,
    batch_size: int,
    context_length: int,
    gradient_accumulation_steps: int,
    device: torch.device,
) -> float:
    if isinstance(gradient_accumulation_steps, bool) or not isinstance(gradient_accumulation_steps, int):
        raise ValueError("gradient_accumulation_steps must be an integer")
    if not 1 <= gradient_accumulation_steps <= 64:
        raise ValueError("gradient_accumulation_steps must be between 1 and 64")
    if batch_size < 1:
        raise ValueError("batch_size must be positive")

    model.train()
    optimizer.zero_grad(set_to_none=True)
    micro_batch_losses: list[float] = []

    for _ in range(gradient_accumulation_steps):
        inputs, targets = make_batch(tokens, batch_size, context_length, device)
        logits = model(inputs)
        loss = F.cross_entropy(
            logits.reshape(-1, model.config.vocab_size),
            targets.reshape(-1),
        )
        if not torch.isfinite(loss):
            optimizer.zero_grad(set_to_none=True)
            raise RuntimeError("non-finite loss during gradient accumulation")
        (loss / gradient_accumulation_steps).backward()
        micro_batch_losses.append(float(loss.detach().cpu()))

    gradient_norm = torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
    if not torch.isfinite(gradient_norm):
        optimizer.zero_grad(set_to_none=True)
        raise RuntimeError("non-finite gradient norm during training")
    optimizer.step()
    return sum(micro_batch_losses) / len(micro_batch_losses)


@torch.no_grad()
def estimate_loss(
    model: SkillTradeTransformer,
    tokens: torch.Tensor,
    *,
    batch_size: int,
    context_length: int,
    batches: int,
    device: torch.device,
) -> float:
    was_training = model.training
    model.eval()
    losses = []
    for _ in range(batches):
        inputs, targets = make_batch(tokens, batch_size, context_length, device)
        logits = model(inputs)
        loss = F.cross_entropy(logits.reshape(-1, model.config.vocab_size), targets.reshape(-1))
        losses.append(float(loss.cpu()))
    if was_training:
        model.train()
    return sum(losses) / len(losses)


def main() -> int:
    args = parse_args()
    if not args.corpus.is_file() or not args.tokenizer.is_file():
        raise SystemExit("Corpus and tokenizer must both exist as files.")
    validate_args(args)
    random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.set_num_threads(args.threads)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    corpus_sha256 = hashlib.sha256(args.corpus.read_bytes()).hexdigest()
    tokenizer_sha256 = __import__("hashlib").sha256(args.tokenizer.read_bytes()).hexdigest()
    text = args.corpus.read_text(encoding="utf-8")
    tokenizer = ByteBPETokenizer.load(args.tokenizer)
    encoded = tokenizer.encode(text)
    if len(encoded) > 8_000_000:
        raise SystemExit("Encoded corpus exceeds the 8-million-token safety limit.")

    config = ModelConfig(
        vocab_size=tokenizer.vocab_size,
        context_length=args.context_length,
        max_sequence_length=args.context_length,
        d_model=args.d_model,
        num_layers=args.layers,
        num_heads=args.heads,
    )
    validation_size = max(config.context_length + 1, int(len(encoded) * args.validation_fraction))
    training_size = len(encoded) - validation_size
    if training_size < config.context_length + 1:
        raise SystemExit(
            "Corpus is too small for the selected context and validation fraction. "
            "Use a larger corpus or reduce --context-length."
        )
    training_tokens = torch.tensor(encoded[:training_size], dtype=torch.long)
    validation_tokens = torch.tensor(encoded[training_size:], dtype=torch.long)

    manifest_path = args.output.with_suffix(args.output.suffix + ".manifest.json")
    training_manifest = build_training_manifest(
        corpus_path=args.corpus,
        tokenizer_path=args.tokenizer,
        model_config=config.to_dict(),
        seed=args.seed,
        learning_rate=args.learning_rate,
        batch_size=args.batch_size,
        gradient_accumulation_steps=args.gradient_accumulation_steps,
        threads=args.threads,
        validation_fraction=args.validation_fraction,
        torch_version=torch.__version__,
        device=str(device),
    )

    if args.resume:
        verify_training_manifest(manifest_path, training_manifest)
        model, optimizer, start_step, best_loss, saved_tokenizer = load_checkpoint(
            args.output,
            device=device,
            tokenizer_sha256=tokenizer_sha256,
            corpus_sha256=corpus_sha256,
        )
        if saved_tokenizer != str(args.tokenizer):
            raise SystemExit("Checkpoint tokenizer path differs from the selected tokenizer.")
        if model.config != config:
            raise SystemExit("Checkpoint model configuration differs from the requested configuration.")
    else:
        model = SkillTradeTransformer(config).to(device)
        optimizer = torch.optim.AdamW(model.parameters(), lr=args.learning_rate)
        start_step, best_loss = 0, float("inf")
        save_training_manifest(manifest_path, training_manifest)

    effective_batch_size = args.batch_size * args.gradient_accumulation_steps
    print(
        f"device={device} micro_batch={args.batch_size} "
        f"gradient_accumulation={args.gradient_accumulation_steps} "
        f"effective_batch={effective_batch_size}"
    )

    final_step = start_step + args.steps
    for step in range(start_step, final_step):
        loss_value = train_optimizer_step(
            model,
            optimizer,
            training_tokens,
            batch_size=args.batch_size,
            context_length=config.context_length,
            gradient_accumulation_steps=args.gradient_accumulation_steps,
            device=device,
        )
        if (step + 1) % 10 == 0 or step == start_step:
            print(f"step={step + 1} train_loss={loss_value:.4f}")

        if (step + 1) % args.eval_interval == 0 or step + 1 == final_step:
            validation_loss = estimate_loss(
                model,
                validation_tokens,
                batch_size=args.batch_size,
                context_length=config.context_length,
                batches=args.eval_batches,
                device=device,
            )
            best_loss = min(best_loss, validation_loss)
            print(
                f"step={step + 1} validation_loss={validation_loss:.4f} "
                f"best_validation_loss={best_loss:.4f}"
            )
            save_checkpoint(
                args.output,
                model,
                optimizer,
                step=step + 1,
                best_loss=best_loss,
                tokenizer_path=str(args.tokenizer),
                tokenizer_sha256=tokenizer_sha256,
                corpus_sha256=corpus_sha256,
            )

    print(f"Training complete on {device}. Checkpoint: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
