# SkillTrade agent catalog

The product defines eight specialist roles. The catalog is metadata and a planning contract; it does not pretend that every specialist already has an inference worker.

| Agent | Runtime target | Status | Phase |
|---|---|---|---:|
| MARKET | Shared | Planned | 1 |
| RESEARCH | Shared | Planned | 1 |
| BULL | Shared | Implemented | 2 |
| BEAR | Shared | Implemented | 2 |
| STRATEGY | Desktop | Planned | 3 |
| STRATEGY_AUTHOR | Desktop | Planned | 3 |
| RISK | Shared | Planned | 4 |
| CRITIC | Shared | Implemented | 5 |

The implementation status refers to registered workers in the current BULL → BEAR → CRITIC debate runtime. It does not imply that market-data ingestion, research retrieval, strategy generation or risk analysis are complete.

## Runtime boundaries

- `neural_core/agent_catalog.py` is the canonical metadata registry.
- Every role declares the data classes it may read.
- Catalog entries cannot grant action execution capabilities.
- Agent-created memory remains a proposal until owner approval.
- The initial product mode remains research and PAPER analysis with public read-only market data.
- Exchange private APIs, order placement and LIVE trading remain unavailable.

## Delivery sequence

1. Add public market-data ingestion with source timestamps, symbol normalization and stale-data rejection.
2. Add research-document ingestion with source metadata, hashes and license/provenance tracking.
3. Connect MARKET and RESEARCH workers to the coordinator.
4. Add STRATEGY and STRATEGY_AUTHOR proposal workers.
5. Add RISK review and require it before a proposal is considered validated.
6. Keep CRITIC as an independent final review; a separate model is configured explicitly in the local model router.

Run catalog tests:

```powershell
python -m unittest neural_core.tests.test_agent_catalog -v
```
