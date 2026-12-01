# Neural Core runtime — first implementation slice

This module is a local, standard-library-only orchestration foundation. It does not replace the pretrained model runtime and does not enable any trading execution.

## Components

- `TaskStore`: SQLite task state, append-only task events, a transactional creation outbox, and crash recovery.
- `TaskEngine`: bounded task lifecycle with idempotent submission and fail-closed error handling.
- `PolicyEngine`: explicit capability allow-list; dangerous capabilities are denied even if a caller tries to grant them.
- `AgentRuntime`: registered worker interface, bounded concurrency, timeouts and report-contract checks.
- `Supervisor`: BULL and BEAR receive the same evidence snapshot independently; CRITIC receives both reports afterwards.
- `MemoryEngine`: owner notes are immediately approved; agent-proposed memories remain invisible until owner approval and can be archived.

## Local use

Python 3.12+ is required. No additional package is needed for this runtime slice.

```python
import asyncio
from neural_core.runtime import (
    AgentReport,
    AgentRuntime,
    Supervisor,
    TaskEngine,
    TaskStore,
)

class DemoWorker:
    def __init__(self, agent_id: str) -> None:
        self.agent_id = agent_id

    async def run(self, objective: str, context: dict) -> AgentReport:
        return AgentReport(
            agent_id=self.agent_id,
            status="complete",
            summary=f"{self.agent_id} reviewed the request.",
        )

async def main() -> None:
    store = TaskStore("data/skilltrade-neural-core.sqlite3")
    runtime = AgentRuntime(
        [DemoWorker("bull"), DemoWorker("bear"), DemoWorker("critic")],
        max_concurrency=1,
    )
    engine = TaskEngine(store, Supervisor(runtime))
    task = engine.submit("Review a proposed system design")
    completed = await engine.execute(task.id)
    print(completed.status, completed.result_json)
    store.close()

asyncio.run(main())
```

Workers above are deterministic examples of the interface, not language models. Connect Ollama / llama.cpp through explicit adapters in a later stage. On the 16 GB PC profile, keep local generation concurrency at one; the BULL/BEAR orchestration remains logically independent and CRITIC runs after both reports.

## Tests

```powershell
python -m unittest discover -s neural_core/tests -v
```

The existing CI workflow already runs this unittest discovery command on Python 3.12.

## Safety and current limitations

- No worker receives shell, filesystem, credential, private exchange or order capabilities.
- `PolicyEngine` is a local gate, not a substitute for OS sandboxing.
- Agent reports are untrusted; the current slice stores a bounded summary and marks all deliberation results `execution_eligible=false` and `exchange_order_sent=false`.
- Agent memory is not trusted by default. Owner approval is required before retrieval.
- SQLite is local to one device. This module does not implement cross-device synchronization or Android Room persistence.
- The outbox schema is created with task submission; a dedicated delivery/acknowledgement worker is a subsequent implementation step.
- This module does not provide a pretrained GPT-class model. The in-house Transformer remains an experimental training project.
