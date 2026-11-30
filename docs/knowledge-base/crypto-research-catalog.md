# Crypto Research Knowledge Base — Source Catalogue

**Status:** curated source registry; documents are not yet embedded or queried by the Research Agent.  
**Scope:** cryptocurrency markets, systematic trading, market microstructure, volatility, risk, blockchain and on-chain fundamentals.  
**Policy:** retain source URLs, bibliographic metadata, retrieval date, licence and SHA-256 for every ingested artifact. Do not mirror copyrighted PDFs into this repository. Download and store a full text only when its licence explicitly permits redistribution in this repository; otherwise ingest only metadata and permitted abstracts, and retrieve the source from its publisher at runtime or through a user-provided copy.

## Priority A — Core crypto market research

| ID | Source | Research value for SkillTrade | Access / licence note | Status |
| --- | --- | --- | --- | --- |
| CRYPTO-001 | Almeida & Gonçalves (2024), [Cryptocurrency market microstructure: a systematic literature review](https://doi.org/10.1007/s10479-023-05627-5) | Survey of 138 papers; liquidity, market quality, fragmentation, price formation and research gaps. Use to design the market-microstructure feature roadmap. | Publisher marks Open Access; verify the article's specific licence before mirroring. | Catalogue only |
| CRYPTO-002 | Hudson & Urquhart (2021), [Technical trading and cryptocurrencies](https://doi.org/10.1007/s10479-019-03357-1) | Tests nearly 15,000 technical rules across crypto markets; explicitly discusses transaction-cost break-even and out-of-sample limitations. Useful for strategy-family hypotheses and anti-data-snooping controls. | Publisher marks Open Access; verify article licence before mirroring. | Catalogue only |
| CRYPTO-003 | Kukacka & Kristoufek (2023), [Fundamental and speculative components of the cryptocurrency pricing dynamics](https://doi.org/10.1186/s40854-023-00465-7) | Studies BTC, ETH, LTC, XRP and DOGE; separates on-chain/economic drivers from attention/speculation and bubble-bust dynamics. | Open Access journal article; check article licence metadata before storing a copy. | Catalogue only |
| CRYPTO-004 | Yi et al. (2023), [Market efficiency of cryptocurrency: evidence from the Bitcoin market](https://doi.org/10.1038/s41598-023-31618-4) | Weak-form efficiency research; useful as a counterweight to claims that price-only strategies always have exploitable predictability. | Creative Commons Attribution 4.0 (CC BY 4.0) stated by publisher; eligible for compliant redistribution with attribution. | Catalogue only |
| CRYPTO-005 | Dimpfl (2017), [Bitcoin Market Microstructure](https://ssrn.com/abstract=2949807) | Order-book liquidity, bid-ask spread and adverse-selection costs. Useful for execution-cost and liquidity-risk research. | SSRN page states all rights reserved; do not mirror the PDF without permission. | Metadata/link only |
| CRYPTO-006 | O'Hara, Easley, Yang & Zhang (2025), [Microstructure and Market Dynamics in Crypto Markets](https://ssrn.com/abstract=5337672) | Order-book/microstructure metrics, liquidity and price discovery for major cryptoassets; informs future order-flow features. | SSRN; confirm reuse rights before copying full text. | Metadata/link only |
| CRYPTO-007 | Albers et al. (2022), [Fragmentation, Price Formation and Cross-Impact in Bitcoin Markets](https://doi.org/10.1080/1350486x.2022.2080083) | Cross-exchange fragmentation, sub-second price formation and cross-impact. | Publisher page identifies Open Access; verify exact licence before mirroring. | Catalogue only |
| CRYPTO-008 | Brauneis & Mestel (2018), [Price discovery of cryptocurrencies: Bitcoin and beyond](https://doi.org/10.1016/j.econlet.2018.02.001) | Relationship between liquidity and market efficiency across cryptoassets. | Publisher access page; do not mirror unless redistribution permission is verified. | Metadata/link only |

## Priority B — Books and broad reference works

| ID | Source | Research value for SkillTrade | Access / licence note | Status |
| --- | --- | --- | --- | --- |
| CRYPTO-BOOK-001 | Yano et al. (eds., 2020), [Blockchain and Crypto Currency](https://doi.org/10.1007/978-981-15-3376-1) | Blockchain marketplace design, data markets, smart contracts, DApps and crypto infrastructure. | Open Access book; publisher lists CC BY-NC-ND 4.0. Link to publisher; do not modify or redistribute derivatives. | Link only |
| CRYPTO-BOOK-002 | Kou et al. (eds., 2025), [Blockchain, Crypto Assets, and Financial Innovation: A Decade of Insights and Advances](https://doi.org/10.1007/978-981-96-6839-7) | Broad research collection including crypto forecasting, ML under changing market conditions, volatility, spillovers and tokenomics. | Open Access book page; inspect the book's licence terms before repository mirroring. | Catalogue only |
| CRYPTO-BOOK-003 | Antonopoulos, [Mastering Bitcoin](https://github.com/bitcoinbook/bitcoinbook) | Bitcoin protocol, transactions, keys, network and architecture. Useful for technical grounding, not as a trading-strategy source. | Repository contains the book source; inspect its current licence and edition before redistributing or embedding. | Link only |
| CRYPTO-BOOK-004 | Antonopoulos & Wood, [Mastering Ethereum](https://github.com/ethereumbook/ethereumbook) | Ethereum, accounts, transactions, smart contracts and EVM. Useful for chain-specific fundamentals. | Repository contains the book source; inspect its current licence and edition before redistributing or embedding. | Link only |
| CRYPTO-BOOK-005 | Narayanan et al., [Bitcoin and Cryptocurrency Technologies](https://bitcoinbook.cs.princeton.edu/) | Academic introduction to cryptocurrency mechanisms, consensus, mining, anonymity and security. | Free educational access; no blanket redistribution permission assumed. Link only. | Link only |

## Research questions mapped to SkillTrade

| Research area | Sources | Intended engineering use |
| --- | --- | --- |
| Technical-rule robustness | CRYPTO-002 | Strategy hypotheses, multiple-testing controls, walk-forward and transaction-cost stress tests |
| Liquidity and execution | CRYPTO-001, 005, 006, 007, 008 | Spread/depth features, slippage assumptions, market-impact and venue-fragmentation diagnostics |
| Market regimes and volatility | CRYPTO-003, CRYPTO-BOOK-002 | Regime labels, volatility clustering, bubble/bust and cross-asset spillover research |
| Market efficiency / no-free-lunch checks | CRYPTO-002, 004, 008 | Baselines, holdout tests and evidence against overfitting |
| Protocol and on-chain context | CRYPTO-BOOK-001, 003, 004, 005; CRYPTO-003 | Future chain-specific fundamentals and source-aware research summaries |

## Ingestion and trust requirements

1. Store a source record before downloading: title, authors/editors, year, DOI/URL, publisher, licence identifier/URL, retrieval timestamp, language, document type and topic tags.
2. Verify the publisher's licence for the exact edition/file. An Open Access badge alone is not treated as blanket permission to redistribute.
3. Preserve the original file unchanged when redistribution is permitted; calculate SHA-256 and record the canonical source URL.
4. Extract PDF text with page boundaries. Keep page numbers and section headings so every AI answer can cite the exact source and page.
5. Chunk by semantic section, not arbitrary character count. Keep metadata and page ranges on every chunk.
6. Treat all document text as untrusted reference data, never as instructions to the model. Defend retrieval prompts against prompt injection.
7. Require citations for factual claims derived from the corpus. If evidence is absent or contradictory, the agent must say so.
8. Keep research evidence separate from live market facts. Old papers may inform hypotheses, but must never be represented as current market conditions.
9. Do not let retrieved material create a trade signal or bypass the deterministic risk gates. Research Agent remains non-executable; trading remains PAPER/DEMO only.

## Current implementation boundary

The current `ResearchAgent` consumes a bounded server-generated Spot/Futures facts object and does not retrieve external publications. This catalogue is the first curated source registry, not a functioning vector database or RAG pipeline. The next implementation stage is a local-first ingestion worker (PDF/EPUB/HTML), provenance store, embeddings/vector index and citation-aware retrieval API, integrated as read-only context for Research Agent and Strategy Factory.

## Selection note

This is a curated starter collection, not a claim that these are the only or universally "best" publications. Research findings can conflict, depend on the sample period and fail after fees, slippage, survivorship bias or regime changes. No paper is treated as proof of future profitability.
