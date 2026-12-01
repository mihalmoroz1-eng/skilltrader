# SkillTrade Neural Core — tokenizer prototype

This directory contains the first independent building block for the experimental, locally trained SkillTrade model: a deterministic byte-level BPE tokenizer.

## Requirements

- Python 3.12+
- Python standard library only; no external package or paid API

## Train

Prepare a UTF-8 text corpus, one or more lines, then run from the repository root:

```powershell
python -m neural_core.train_tokenizer --input .\data\corpus.txt --output .\artifacts\skilltrade-tokenizer.json --vocab-size 8192 --min-frequency 2
```

The trainer reads at most 64 MiB, writes a versioned JSON merge table, and does not download data or model weights.

## Test

```powershell
python -m unittest discover -s neural_core/tests -v
```

## Scope and limitations

- IDs 0–255 represent raw UTF-8 bytes; learned merge tokens follow them.
- Training is deterministic for the same ordered corpus and settings.
- The tokenizer round-trips valid UTF-8 text and supports non-English text.
- This is an educational tokenizer prototype, not a GPT model and not yet integrated with the existing Ollama/Android runtimes.
- The initial trainer uses a straightforward in-memory pair-counting algorithm. It is intended for small curated corpora, not web-scale training.
- Do not place secrets, personal account data, exchange credentials, or private trading records in the corpus.

Next implementation stage: a resumable CPU-first Transformer training engine with checkpoint validation, bounded memory use, deterministic seeds, and tests. The training engine must remain separate from inference and from all trading execution paths.
