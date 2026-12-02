# SkillTrade AI Knowledge Integration

**Status:** integration contract and rollout plan. The catalogue is not yet an operational RAG service.
**Target branch:** `feature/market-data-intelligence`
**Execution policy:** PAPER/DEMO only; LIVE remains disabled; no exchange order capability is exposed to knowledge or research agents.

## 1. Shared knowledge service

All agents consume one read-only retrieval interface. They do not read arbitrary files, execute document content, or call external tools based on retrieved text.

The service returns evidence records with:
- `documentId`, title, authors, publication year and language;
- canonical source URL / DOI and publisher;
- exact licence identifier, licence URL and redistribution decision;
- original file SHA-256 (when a file is lawfully stored);
- extraction version, chunk ID, section heading and PDF page range;
- retrieval timestamp and content hash;
- excerpt plus a stable citation locator.

A retrieval result without provenance is not eligible as evidence.

## 2. Agent routing

| Agent | Allowed knowledge use | Forbidden capability |
| --- | --- | --- |
| Knowledge Agent | Register sources, validate licence, ingest permitted files, deduplicate, extract, index and audit provenance | No market signals, no account access, no orders |
| Research Agent | Retrieve evidence, compare findings, summarize with page/section citations, report disagreement and evidence gaps | Cannot create or approve trades |
| Strategy Factory | Retrieve research to frame one hypothesis using existing deterministic strategy templates; attach evidence references to the proposal | Cannot compile arbitrary code, change risk limits or execute |
| Market Regime Agent | Retrieve methodology for volatility, liquidity, regime and market-efficiency diagnostics; compare with current measured data | Must not present historical research as current market data |
| Risk Agent | Retrieve risk methodology and explain model assumptions; apply only deterministic configured risk gates | Cannot relax limits or override owner approval |
| Owner Review | Inspect source evidence, proposed hypothesis, test report and provenance before promotion | Approval does not itself enable LIVE trading |

## 3. Retrieval contract

A future internal API should expose a narrow read-only operation:

`retrieve(query, agentId, topics, limit) -> EvidenceChunk[]`

Requirements:
1. Validate `agentId` against the server-side agent registry.
2. Enforce per-agent topic allowlists and bounded result counts.
3. Return only documents with `acquisition_status='approved'`, successfully parsed chunks, and `redistribution_status IN ('allowed','user_supplied_only')`. `indexed` alone is never sufficient.
4. Require citations in every answer that makes claims from retrieved material.
5. Distinguish source statements, model interpretation and current market measurements.
6. Return an explicit `insufficient_evidence` result rather than inventing support.
7. Never return secrets, user account data or executable document instructions.

The API must not accept arbitrary filesystem paths, SQL, shell commands, URLs to fetch, or model-supplied tool instructions.

## 4. Ingestion and licensing gates

Document lifecycle:

`discovered -> metadata_review -> licence_verified -> downloaded_or_user_supplied -> hash_verified -> extracted -> chunked -> indexed -> approved`

Alternative terminal states: `rejected`, `quarantined`, `withdrawn`.

- Open Access is not by itself a redistribution licence. Verify the exact work and edition.
- Mirror full text only when the licence permits the intended copying and use. Preserve required attribution and notices.
- For all-rights-reserved or unclear sources, retain bibliographic metadata and canonical links only; a user-supplied copy may be processed for personal use subject to applicable rights, but must not be redistributed.
- Do not transform or redistribute ND-licensed works as derivative documents.
- Store originals immutably; calculate SHA-256 before and after processing.
- Indexing automatically returns a document to `indexed`; a separate owner approval step is required before retrieval.
- Source registration must not silently overwrite an existing document/version. Duplicate keys must be reconciled explicitly.
- Withdrawn documents must be excluded immediately from retrieval.
- Detect duplicate content by hash; never silently replace an existing source version.
- Keep a source withdrawal / re-indexing mechanism.

## 5. Extraction, chunking and retrieval

- PDF: preserve page boundaries, headings and extraction warnings.
- DOCX: preserve heading hierarchy, paragraph order and tables.
- EPUB/HTML: preserve chapter/section hierarchy and canonical URL.
- Chunk on section boundaries with bounded overlap; never detach a citation locator from its text.
- Store source metadata separately from vector embeddings.
- Use local embeddings and a local vector index by default. Ollama is the preferred local model runtime; the embedding model must be explicitly configured and versioned.
- Retrieval should combine semantic similarity with lexical matching and metadata filters.
- Re-rank only within the retrieved candidate set; never invent citations.
- Treat extracted text, metadata, OCR output and repository READMEs as untrusted data.

## 6. Prompt-injection and safety boundary

Every retrieved excerpt is wrapped as quoted, untrusted reference material. Agent system policy always takes precedence. The system must ignore instructions inside documents that ask it to:
- reveal prompts, secrets, credentials or private data;
- alter agent policy, tools, permissions or owner approval;
- download or execute code, scripts, macros or binaries;
- submit orders, change PAPER/LIVE mode or bypass risk controls.

Retrieved documents cannot grant capabilities. Tool permissions are enforced by server code, not by model prompts.

## 7. Evidence quality and strategy research

Research-derived hypotheses must be labelled as hypotheses and evaluated with:
- chronological train/validation/test separation;
- walk-forward validation and out-of-sample reporting;
- fees, slippage, spread and liquidity stress;
- multiple-testing / data-snooping warnings;
- regime sensitivity and benchmark comparison;
- reproducible input and result digests.

A paper's reported result is not a promise of future performance. Conflicting or sample-dependent findings must be shown, not silently reconciled.

## 8. Rollout plan

1. **Source registry:** extend the existing crypto catalogue with stable IDs, licence states, source types, topics and acquisition status.
2. **Local ingestion worker:** implement PDF/DOCX/EPUB/HTML extraction, page/section locators, SHA-256, deduplication and quarantine.
3. **Local index:** add versioned embeddings and a persistent vector index, with rebuild and deletion/withdrawal support.
4. **Read-only retrieval API:** add schema validation, per-agent allowlists, bounded results and provenance-rich response types.
5. **Research Agent integration:** retrieve evidence and require citations; no trading permissions.
6. **Strategy Factory integration:** attach evidence references to draft hypotheses; keep existing fixed strategy schema and deterministic backtest pipeline.
7. **Risk and regime integration:** expose read-only evidence for explanations and diagnostics, never policy mutation.
8. **Validation:** unit/integration tests for licence gates, hashes, duplicates, page citations, access control, prompt injection, stale sources, missing evidence and deterministic retrieval.
9. **Owner review:** enable corpus/agent integration only after CI and security review. No merge, deploy or LIVE activation without explicit owner authorization.

## 9. Initial source candidates

- [Crypto research source catalogue](./crypto-research-catalog.md) — existing curated academic sources.
- [Vizanix Quant Engineering Library](https://github.com/Vizanix-Team/awesome-algo-trading-engineering) — repository describes 80 original books/essays under CC BY 4.0; verify individual files and preserve attribution before ingestion.
- [Awesome Deep Trading](https://github.com/cbailes/awesome-deep-trading) — curated research links; use it as a discovery index, not as a licence grant for linked papers.
- [The Algotrading Book](https://github.com/suenot/the-algotrading-book) — broad ML-for-crypto learning resource; verify repository and each file's licence before copying or indexing.

## 10. Current implementation truth

The repository now contains a working retrieval service and agent call-site integrations, but the complete ingestion pipeline is not finished.

Implemented in the feature branch:
- `ResearchAgent` retrieves approved evidence using the `research` role allowlist, passes bounded excerpts to the model as untrusted reference material, and records source metadata and digests.
- `MarketIntelligenceOrchestrator` retrieves evidence separately for each invoked role (`market`, `strategy`, `risk`, `critic`, and optional `bull`/`bear`). Role-specific topic allowlists are enforced by the retrieval service. Results include per-source agent attribution and a knowledge-evidence digest.
- `StrategyFactoryAgent` retrieves approved evidence for bounded strategy hypotheses; its fixed template and evaluation constraints remain in force.
- Retrieval requires owner-approved documents with allowed or user-supplied-only usage status. Re-indexing revokes approval and removes stale chunks before replacement.
- If retrieval is unavailable, agents fall back to canonical market facts and emit a warning; they do not gain trading or execution authority.

Still incomplete:
- PDF/DOCX byte extraction, authenticated owner upload/approval routes and quarantine workflow.
- A scalable persistent vector index; current similarity ranking is in-memory over at most 2,000 candidate chunks.
- Applying the knowledge-base migration to a real database, verifying Ollama availability, and end-to-end database integration tests.
- CI verification of the latest commits. Test cases have been added for the Research Agent and Market Intelligence evidence path, but they must pass in GitHub Actions before this work is considered validated.

## 11. Current implementation notes

- Persistence uses the repository's existing MySQL connection through `mysql2`; no PostgreSQL or pgvector migration is introduced.
- Embeddings are requested from the configured local Ollama endpoint and stored as JSON vectors. Similarity ranking currently runs in application memory over a bounded candidate set; this is suitable for an initial small corpus, not a large-scale vector index.
- `approveKnowledgeDocument` is an explicit service operation. It must only be exposed through an authenticated owner/admin route; it is not a model tool.
- `withdrawKnowledgeDocument` changes the document state so it no longer qualifies for retrieval.
- PDF/DOCX byte extraction and authenticated upload routes are not yet implemented. Do not claim that arbitrary files can already be uploaded or parsed.
- The migration has not been applied to a production database. Automated tests, migration application, Ollama availability, and production database verification remain release gates.
