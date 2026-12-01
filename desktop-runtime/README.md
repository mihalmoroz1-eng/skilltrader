# SkillTrade PC local worker

This is the first Windows/PC-local runtime slice. It is a loopback-only worker host for the existing `AgentWorkerBridge`; it is not yet a complete desktop UI or a replacement for the independent Android app.

## Requirements

- Node.js 22+
- Ollama installed locally and running on its default loopback endpoint `127.0.0.1:11434`
- A model already downloaded by the owner (example only: `qwen3:4b`)
- A random worker token of at least 32 characters

## Start

PowerShell:

```powershell
$env:SKILLTRADE_WORKER_TOKEN = "<generate-a-random-32+-character-secret>"
$env:SKILLTRADE_OLLAMA_MODEL = "qwen3:4b"
pnpm desktop:runtime
```

Generate a token locally without sending it anywhere:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$env:SKILLTRADE_WORKER_TOKEN = [Convert]::ToBase64String($bytes)
```

The service binds only to `127.0.0.1:9000`. Health check: `http://127.0.0.1:9000/health`.

## Security and current limits

- No LAN or public network listener; no CORS; no cloud relay.
- Authenticated worker endpoint, constant-time token comparison, strict shared Zod contract and SHA-256 input/output digests.
- Fixed Ollama URL on loopback; no user-controlled endpoint or SSRF path.
- One active inference at a time with a FIFO in-memory queue for up to three waiting tasks; expired and disconnected requests are removed before inference.
- Queue state is volatile by design: a PC worker restart drops waiting tasks; durable mission storage remains a separate coordinator responsibility.
- Bounded input, output, timeout and generation.
- No tools, external network access, exchange credentials, account access, trade execution or persistent queue.
- `strategy_backtest` requests can only review supplied backtest results; the model does not execute or fabricate a backtest.
- Model downloads are owner-initiated. This host does not install Ollama or download model weights.
- The worker token must be configured identically in the local caller; do not commit it, put it in the Android app, or write it to logs.

The runtime is not wired into the main coordinator or Android bridge yet. That requires an explicit local pairing and authenticated routing stage. The PC app must continue to work locally when Android is disconnected, and Android must continue to work when this host is stopped.
