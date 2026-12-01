# Model Router and Retrieval-Augmented Generation

This stage adds local model selection and a guarded retrieval layer. It remains an analysis system: model output is not an executable instruction and cannot authorize actions.

## Model Router

`neural_core/model_router.py` provides:
- role-based routing for BULL, BEAR and CRITIC;
- deterministic priority ordering;
- fallback to a second local Ollama model after a provider or timeout failure;
- per-model success/failure counters;
- one concurrent generation by default to protect a 16 GiB shared-memory PC.

Create a router-backed supervisor:

```python
import asyncio
from neural_core.model_router import build_routed_supervisor

async def main() -> None:
    supervisor = build_routed_supervisor(
        primary_model="qwen2.5:3b",
        fallback_model="qwen2.5:1.5b",
        context_length=2048,
        output_tokens=512,
    )
    result = await supervisor.deliberate(
        "Review the local-first application architecture",
        {"constraints": ["offline", "16 GiB RAM", "open-source"]},
    )
    print(result["reports"]["critic"]["summary"])

asyncio.run(main())
```

Both models must already be installed in Ollama. The fallback is used only when the primary provider call fails; the router does not silently switch models based on a guess about answer quality. Model health counters are process-local and reset at restart.

## Retrieval-Augmented Generation (RAG)

`neural_core/rag.py` wraps each worker and injects only owner-approved, active memory records retrieved from the existing SQLite memory store. Retrieved entries include their source type and SHA-256 digest. They are explicitly labeled as untrusted reference data, never as instructions. Agent-proposed memories remain invisible until the owner approves them.

Compose RAG with the local router:

```python
import asyncio
from neural_core.model_router import build_routed_supervisor
from neural_core.ollama_provider import OllamaAgentWorker, OllamaClient, OllamaSettings
from neural_core.rag import build_rag_supervisor
from neural_core.runtime import MemoryEngine, TaskStore

async def main() -> None:
    store = TaskStore("data/skilltrade.sqlite3")
    memory = MemoryEngine(store)
    client = OllamaClient(OllamaSettings(model="qwen2.5:3b"))
    workers = [
        OllamaAgentWorker("bull", client),
        OllamaAgentWorker("bear", client),
        OllamaAgentWorker("critic", client),
    ]
    supervisor = build_rag_supervisor(workers, memory)
    memory.save_owner_note("The desktop target is 16 GiB RAM and Intel Iris Xe.")
    result = await supervisor.deliberate("Review the desktop memory budget")
    print(result["reports"]["critic"]["summary"])
    store.close()

asyncio.run(main())
```

The example uses a single model directly. For a routed pool, construct `RoutedAgentWorker` instances from one shared `ModelRouter` and pass them to `build_rag_supervisor`. The retrieval layer currently uses bounded lexical matching over approved records, not vector embeddings. Semantic embeddings and document chunk ingestion are a later stage; this avoids adding a heavyweight dependency before benchmarking the target PC.

## Resource and safety limits

- Ollama endpoints remain restricted to loopback HTTP.
- Default generation concurrency is one.
- Retrieved memory is capped at five records and 6,000 characters.
- RAG does not execute retrieved content or treat it as policy.
- The first model is not trusted more than the fallback; CRITIC remains an additional review, not a proof of correctness.
- No shell, file-write, credential, exchange-private API or trading-order capability is exposed.
- No model is downloaded automatically. Install and review licenses for each model before use.

## Tests

```powershell
python -m unittest discover -s neural_core/tests -v
```
