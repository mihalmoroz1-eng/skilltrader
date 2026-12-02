# Model Router and Retrieval-Augmented Generation

This stage adds local model selection and a guarded retrieval layer. It remains an analysis system: model output is not an executable instruction and cannot authorize actions.

## Model Router

`neural_core/model_router.py` provides:
- role-based routing for BULL, BEAR and CRITIC;
- deterministic priority ordering;
- optional independent local model routing for CRITIC;
- fallback to a second local Ollama model after a provider or timeout failure for the configured roles;
- per-model success/failure counters;
- one concurrent generation by default to protect a 16 GiB shared-memory PC.

For the approved PC profile, BULL and BEAR can use DeepSeek-R1 while CRITIC uses a separate Qwen3 model:

```python
import asyncio
from neural_core.model_router import build_routed_supervisor

async def main() -> None:
    supervisor = build_routed_supervisor(
        primary_model="deepseek-r1:8b",
        critic_model="qwen3:8b",
        context_length=2048,
        output_tokens=384,
        timeout_seconds=180,
    )
    result = await supervisor.deliberate(
        "Review the proposed trading research hypothesis",
        {"mode": "PAPER", "exchange_access": "public_read_only"},
    )
    print(result["reports"]["critic"]["summary"])

asyncio.run(main())
```

Install both models in Ollama before running the example. When `critic_model` is set, CRITIC is routed only to that dedicated model; a failure is reported instead of silently reusing the BULL/BEAR model. The optional `fallback_model` applies to BULL and BEAR in this configuration. All model endpoints remain local loopback Ollama services; no hosted or paid fallback is configured. The router serializes inference by default, but Ollama may keep a model resident after a request, so monitor memory before loading two large models on a 16 GiB machine.

For a smaller machine or a single-model setup, omit `critic_model` and use the same local model pool for all three roles:

```python
supervisor = build_routed_supervisor(
    primary_model="qwen2.5:3b",
    fallback_model="qwen2.5:1.5b",
)
```

The fallback is used only when the primary provider call fails; the router does not silently switch models based on a guess about answer quality. Model health counters are process-local and reset at restart.

## Retrieval-Augmented Generation (RAG)

`neural_core/rag.py` wraps each worker and injects only owner-approved, active memory records retrieved from the existing SQLite memory store. Retrieved entries include their source type and SHA-256 digest. They are explicitly labeled as untrusted reference data, never as instructions. Agent-proposed memories remain invisible until the owner approves them.

Compose RAG with the local router:

```python
import asyncio
from neural_core.model_router import build_routed_rag_supervisor
from neural_core.runtime import MemoryEngine, TaskStore

async def main() -> None:
    store = TaskStore("data/skilltrade.sqlite3")
    memory = MemoryEngine(store)
    memory.save_owner_note("The desktop target is 16 GiB RAM and Intel Iris Xe.")
    supervisor = build_routed_rag_supervisor(
        memory,
        primary_model="deepseek-r1:8b",
        critic_model="qwen3:8b",
        context_length=2048,
        output_tokens=384,
    )
    result = await supervisor.deliberate("Review the desktop memory budget")
    print(result["reports"]["critic"]["summary"])
    store.close()

asyncio.run(main())
```

The retrieval layer currently uses bounded lexical matching over approved records, not vector embeddings. Semantic embeddings and document chunk ingestion are a later stage; this avoids adding a heavyweight dependency before benchmarking the target PC.

## Resource and safety limits

- Ollama endpoints remain restricted to loopback HTTP.
- Default generation concurrency is one.
- Retrieved memory is capped at five records and 6,000 characters.
- RAG does not execute retrieved content or treat it as policy.
- CRITIC is a separate model only when `critic_model` is explicitly configured; model diversity is not proof of correctness.
- No shell, file-write, credential, exchange-private API or trading-order capability is exposed.
- No model is downloaded automatically. Install and review licenses for each model before use.
- No paid cloud inference fallback is configured.

## Tests

```powershell
python -m unittest discover -s neural_core/tests -v
```
