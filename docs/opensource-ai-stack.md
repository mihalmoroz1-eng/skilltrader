# Free and open-source AI stack

## Policy

- Local inference is the default: `LLM_PROVIDER=ollama`.
- The SkillTrade backend talks to the local Ollama OpenAI-compatible endpoint. No cloud API key is required.
- The legacy hosted provider is opt-in only with `LLM_PROVIDER=manus`; do not set it for the free/local profile.
- Every model call remains bounded by the existing agent registry budgets, timeout and retry policy.
- Model output is untrusted analysis. It cannot change account state, mutate PAPER positions, override Risk Engine limits or enable LIVE execution.
- A model's weights have their own license. A permissive license for Ollama does not automatically grant a permissive license to every downloaded model.

## Current local provider integration

The server supports:

- `LLM_PROVIDER=ollama` (default)
- `OLLAMA_API_URL=http://127.0.0.1:11434/v1`
- `OLLAMA_MODEL=deepseek-r1:8b` (default primary model)
- `OLLAMA_CRITIC_MODEL=qwen3:8b` (default independent Critic model)

The provider sends requests to `/chat/completions`, omits the Authorization header, maps the completion token limit to `max_tokens`, and does not send provider-specific reasoning fields. The primary model handles all roles except Critic; Critic is explicitly routed to the separately configured Qwen model. The server does not silently download model weights or fall back between models.

Example local setup:

```powershell
# Install Ollama separately from its official project.
ollama --version

# Download a model only after reviewing that model's own license and hardware requirements.
$env:OLLAMA_MODEL = "deepseek-r1:8b"
$env:OLLAMA_CRITIC_MODEL = "qwen3:8b"
ollama pull $env:OLLAMA_MODEL
ollama pull $env:OLLAMA_CRITIC_MODEL

$env:LLM_PROVIDER = "ollama"
$env:OLLAMA_API_URL = "http://127.0.0.1:11434/v1"
$env:OLLAMA_MODEL = "deepseek-r1:8b"
$env:OLLAMA_CRITIC_MODEL = "qwen3:8b"

pnpm test
pnpm check
pnpm build
```

For a remote backend, `127.0.0.1` refers to the backend host, not the Android phone. Do not expose Ollama directly to the public internet; use a private network and an authenticated gateway if a remote host is ever explicitly approved.

## GitHub projects evaluated

| Project | License verified in repository | Intended use | Integration decision |
|---|---|---|---|
| [Ollama](https://github.com/ollama/ollama) | MIT | Local model runtime | Local provider adapter added |
| [LangGraph.js](https://github.com/langchain-ai/langgraphjs) | MIT | Stateful agent graph orchestration | Candidate; evaluate against existing typed mission lifecycle before adding a runtime dependency |
| [FinRobot](https://github.com/AI4Finance-Foundation/FinRobot) | Apache-2.0 | Financial research and analyst workflows | Research reference; Python stack must remain isolated |
| [RD-Agent](https://github.com/microsoft/RD-Agent) | MIT | Research and factor/strategy hypothesis generation | Offline research worker candidate; not on the candle hot path |
| [Qlib](https://github.com/microsoft/qlib) | MIT | Quantitative research, factors and model evaluation | Offline quant research candidate; not a production signal authority |
| [FinRL-Trading](https://github.com/AI4Finance-Foundation/FinRL-Trading) | Apache-2.0 | Reinforcement-learning research and experiments | Offline experimental candidate only |

Repository license files were inspected on 2026-11-29. Transitive Python dependencies, model weights, datasets and third-party data licenses require separate review before bundling or redistribution.

## Integration order

1. Keep the existing TypeScript agent registry and owner-scoped mission ledger as the authoritative runtime contract.
2. Run local Ollama as an optional local inference process. The application must report a clear unavailable-model state if it is stopped.
3. Add LangGraph only if it replaces a real orchestration gap; do not run two competing mission schedulers.
4. Expose FinRobot, RD-Agent and Qlib through a narrow offline research-worker interface with pinned Python dependencies, strict input/output schemas, resource/time limits and no trading credentials.
5. Convert research results into versioned hypotheses. Existing deterministic backtests, walk-forward validation and Risk Engine must accept or reject them.
6. Keep model downloads, Python research workers and model execution out of Android runtime and out of the market-data polling hot path.

## Current limitations

- The local provider adapter is committed but still requires CI verification and a real Ollama smoke test on the target machine.
- No external Python research repository has been vendored or installed into the production dependency graph.
- LangGraph.js has not been added as a dependency; the existing mission lifecycle is retained until a migration demonstrates measurable value.
- The selected default is `deepseek-r1:8b` from Ollama. The Ollama model catalog identifies this tag as the DeepSeek-R1-0528 Qwen3 8B build (about 5.2 GB); the model weights are listed under MIT. The weights are not downloaded automatically. Check available RAM/VRAM and the model manifest before installation. The local model is the inference engine for the existing typed agent roles; it does not receive tools or trading authority.
- Image generation remains on its separate existing integration and is not part of this local text-inference adapter.
