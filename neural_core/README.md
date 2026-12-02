# SkillTrade Neural Core

Experimental, locally trainable decoder-only Transformer. This is the foundation for SkillTrade's own model runtime; it is not yet a GPT-class assistant and is not connected to trading execution.

## Supported environment

- Python 3.12+
- CPU-only PyTorch from the official CPU wheel index
- No paid API, cloud inference, CUDA, or exchange credentials required
- Designed to start on a PC with 8 GiB RAM using the small default configuration

## Install

```powershell
python -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements-neural-core.txt
```

## Hardware profile

Inspect the machine and print a conservative local-training profile before starting a run:

```powershell
python -m neural_core.hardware
```

On Windows, physical and currently available RAM are detected through the operating system. The profile reserves CPU capacity for the desktop, keeps batch size at 1, and reduces model width/context when memory is constrained. It is advisory; it does not silently change an existing checkpoint configuration.

For the TECNO MEGABOOK T1 class of hardware (Core i5-1155G7, 16 GiB RAM, integrated Iris Xe), start with CPU training, 2–4 threads, batch size 1 and context 256. Integrated graphics shares system RAM and is not treated as dedicated VRAM.

## 1. Prepare a corpus and tokenizer

Use licensed, permitted UTF-8 training material. Do not include passwords, personal data, API keys, exchange credentials, private messages, or confidential account/trading records.

The initial tokenizer trainer reads at most 64 MiB:

```powershell
python -m neural_core.train_tokenizer --input .\\data\\corpus.txt --output .\\artifacts\\skilltrade-tokenizer.json --vocab-size 8192 --min-frequency 2
```

## 2. Train the model

```powershell
python -m neural_core.train --corpus .\\data\\corpus.txt --tokenizer .\\artifacts\\skilltrade-tokenizer.json --output .\\artifacts\\skilltrade-neural-core.pt --steps 1000 --batch-size 1 --gradient-accumulation-steps 8 --threads 2
```

Defaults are deliberately conservative: 4 Transformer blocks, 4 attention heads, 128-dimensional embeddings, context 256, batch size 1 and CPU execution. Reduce context or dimensions if the machine approaches its memory limit. Training starts from random weights; it does not inherit knowledge from GPT, Claude, or any other model.

The trainer holds out a deterministic tail segment for validation, reports validation loss, accumulates gradients across 8 micro-batches by default (effective batch size 8 with micro-batch size 1), clips gradients, checks for non-finite loss and gradient norms, and writes atomic checkpoints every 100 optimizer updates. Gradient accumulation increases the effective batch size without retaining multiple forward graphs in memory; it does not make training faster.

Each run writes an atomic `.manifest.json` sidecar next to the checkpoint. It records SHA-256 fingerprints of the corpus and tokenizer, model configuration, seed, optimizer learning rate, micro/effective batch sizes, CPU thread count, validation split, PyTorch version and compute device. Resume requires an exact manifest match as well as matching checkpoint fingerprints; changing the input data, model or training settings requires a new run instead of silently continuing incompatible weights. The manifest is a reproducibility record, not a guarantee of bit-for-bit determinism across hardware or PyTorch builds.

Resume from the last checkpoint with the same model configuration and inputs:

```powershell
python -m neural_core.train --corpus .\\data\\corpus.txt --tokenizer .\\artifacts\\skilltrade-tokenizer.json --output .\\artifacts\\skilltrade-neural-core.pt --steps 1000 --batch-size 1 --threads 2 --resume
```

## 3. Run local inference

Inference loads only the model weights and tokenizer; the original training corpus is not needed. The loader verifies the checkpoint format and tokenizer fingerprint, uses safe `weights_only=True` checkpoint loading, and rejects oversized checkpoints or incompatible vocabularies.

```powershell
python -m neural_core.inference --checkpoint .\\artifacts\\skilltrade-neural-core.pt --tokenizer .\\artifacts\\skilltrade-tokenizer.json --prompt "Объясни, что такое риск-менеджмент" --max-new-tokens 64 --top-k 40 --temperature 0.8 --threads 2 --device cpu
```

Generation is bounded to 128 new tokens, temperature 0.05–2.0, top-k no greater than 256, and 1–4 CPU threads. The byte tokenizer replaces malformed UTF-8 in generated continuations so arbitrary byte samples do not crash the CLI. The model has no end-of-sequence token yet, so generation stops at the requested token limit.

## 4. Run tests

```powershell
python -m unittest discover -s neural_core/tests -v
```

The GitHub CI workflow installs CPU-only PyTorch and runs the Neural Core unit tests on Python 3.12.

## Current capabilities and boundaries

- Deterministic byte-level BPE tokenizer with versioned JSON serialization.
- Decoder-only Transformer with causal self-attention, tied input/output embeddings and autoregressive top-k sampling.
- AdamW optimization, gradient clipping, CPU thread control and atomic resumable checkpoints.
- Separate local inference loader and CLI with checkpoint/tokenizer compatibility checks and bounded generation.
- Tests cover tokenizer round trips, tensor shapes, generation length, prevention of future-token leakage, checkpoint integrity and inference loading.
- This is an experimental small language model. Useful language ability requires a substantial, clean, legally usable corpus and many training steps; a successful build does not imply useful intelligence.
- A first local orchestration slice exists in `neural_core/runtime.py`: SQLite task persistence, crash recovery, policy gating, bounded worker runtime, BULL/BEAR→CRITIC orchestration, and owner-approved lexical memory.
- A real local Ollama adapter exists in `neural_core/ollama_provider.py`.
- Role-based local model routing with deterministic fallback and health counters exists in `neural_core/model_router.py`.
- Bounded retrieval-augmented agent context over owner-approved SQLite memories exists in `neural_core/rag.py`; retrieved content is always treated as untrusted data. See `docs/NEURAL_CORE_ROUTER_RAG.md`.
- The initial trainer uses random windows from one text corpus and is still a prototype. It has a held-out validation tail and input fingerprints, but does not yet provide dataset deduplication, a learning-rate scheduler, or a robust large-corpus streaming pipeline. These are required before serious training runs.
- Never enable LIVE trading through this model. Trading signals must be independently validated and remain subject to explicit owner approval and risk controls.

## Next engineering gates

1. Benchmark peak RAM, tokens/second and checkpoint recovery on the actual Windows PC.
2. Add corpus deduplication, streaming data loading and a reproducible training manifest.
3. Add licensed document ingestion, deduplication, chunk provenance and optional local embeddings after measuring memory use.
4. Benchmark model latency, fallback behavior and peak RAM on the actual Windows PC.
5. Integrate the independent Android inference runtime and authenticated PC/mobile bridge.
