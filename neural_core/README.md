# SkillTrade Neural Core

Experimental, locally trainable decoder-only Transformer. This is the foundation for SkillTrade's own model runtime; it is not yet a GPT-class assistant and is not connected to trading execution.

## Supported environment

- Python 3.12+
- CPU-only PyTorch from the official CPU wheel index
- No paid API, cloud inference, CUDA, or exchange credentials required
- Designed to start on a PC with 8 GiB RAM using the small default configuration

Install the optional training runtime:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements-neural-core.txt
```

## Hardware profile\n\nInspect the machine and print a conservative local-training profile before starting a run:\n\n```powershell\npython -m neural_core.hardware\n```\n\nOn Windows, physical and currently available RAM are detected through the operating system. The profile reserves CPU capacity for the desktop, keeps batch size at 1, and reduces model width/context when memory is constrained. It is advisory; it does not silently change an existing checkpoint configuration. For the TECNO MEGABOOK T1 class of hardware (Core i5-1155G7, 16 GiB RAM, integrated Iris Xe), start with CPU training, 2–4 threads, batch size 1 and context 256. Integrated graphics shares system RAM and is not treated as dedicated VRAM.\n\n## 1. Prepare a corpus

Create a UTF-8 text file with licensed, permitted training material. Do not include passwords, personal data, API keys, exchange credentials, private messages, or confidential account/trading records.

The initial tokenizer trainer reads at most 64 MiB:

```powershell
python -m neural_core.train_tokenizer --input .\data\corpus.txt --output .\artifacts\skilltrade-tokenizer.json --vocab-size 8192 --min-frequency 2
```

## 2. Train the model

```powershell
python -m neural_core.train --corpus .\data\corpus.txt --tokenizer .\artifacts\skilltrade-tokenizer.json --output .\artifacts\skilltrade-neural-core.pt --steps 1000 --batch-size 1 --threads 2
```

Defaults are deliberately conservative: 4 Transformer blocks, 4 attention heads, 128-dimensional embeddings, context 256, batch size 1 and CPU execution. Reduce context or dimensions if the machine approaches its memory limit. Training starts from random weights; it does not inherit knowledge from GPT, Claude, or any other model.

The trainer holds out a deterministic tail segment for validation, reports validation loss, clips gradients, checks for non-finite loss, and writes atomic checkpoints every 100 steps. Each checkpoint stores SHA-256 fingerprints of the corpus and tokenizer; resume is refused if either changes. Resume from the last checkpoint with the same model configuration and inputs:

```powershell
python -m neural_core.train --corpus .\data\corpus.txt --tokenizer .\artifacts\skilltrade-tokenizer.json --output .\artifacts\skilltrade-neural-core.pt --steps 1000 --batch-size 1 --threads 2 --resume
```

## 3. Run tests

```powershell
python -m unittest discover -s neural_core/tests -v
```

The GitHub CI workflow installs CPU-only PyTorch and runs tokenizer, configuration and Transformer tests on Python 3.12.

## Current capabilities and boundaries

- Deterministic byte-level BPE tokenizer with versioned JSON serialization.
- Decoder-only Transformer with causal self-attention, tied input/output embeddings and autoregressive top-k sampling.
- AdamW optimization, gradient clipping, CPU thread control and atomic resumable checkpoints.
- Tests cover tensor shapes, generation length and prevention of future-token leakage.
- The model is an experimental small language model. Useful language ability requires a substantial, clean, legally usable corpus and many training steps; a successful build does not imply useful intelligence.
- No autonomous agent orchestration, Android runtime, voice, device bridge, retrieval memory, or trading execution is included in this module yet.
- The initial trainer uses random windows from one text corpus and is still a prototype. It has a held-out validation tail and input fingerprints, but does not yet provide dataset deduplication, a learning-rate scheduler, or a robust large-corpus streaming pipeline. These are required before serious training runs.
- Never enable LIVE trading through this model. Trading signals must be independently validated and remain subject to explicit owner approval and risk controls.

## Next engineering gates

1. Add held-out validation, dataset integrity checks and reproducible training manifests.
2. Add tokenizer fingerprint checks and checkpoint compatibility tests.
3. Benchmark peak RAM, tokens/second and checkpoint recovery on the actual Windows PC.
4. Only then design the independent Android inference runtime and authenticated PC/mobile bridge.
