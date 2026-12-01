import { describe, expect, it, vi } from "vitest";
import type { InvokeParams, InvokeResult } from "../../_core/llm";
import type { ProcessedMarketData } from "../../market-data/core/MarketDataProcessor";
import type { FuturesLiquidityResult } from "../../futures-intelligence/core/FuturesLiquidityTypes";
import type { EvidenceChunk } from "../../knowledge/KnowledgeBaseService";
import { ResearchAgent, ResearchAgentOutputError, ResearchAgentTrustGateError } from "../core/ResearchAgent";

const now = 1_800_000_000_000;
function processed(): ProcessedMarketData {
  const interval = 900_000;
  const candles = Array.from({ length: 60 }, (_, i) => {
    const openTime = now - 60 * interval + i * interval;
    return { openTime, closeTime: openTime + interval - 1, open: "100", high: "102", low: "99", close: "101", volume: "20", quoteVolume: "2020", tradeCount: 12 };
  });
  return {
    symbol: "BTCUSDT", interval: "15m", source: "binance-spot", fetchedAt: now - 1_000,
    freshness: "live", candles, processedAt: now,
    quality: { status: "ready", inputCandleCount: 60, closedCandleCount: 60, incompleteCandleCount: 0,
      gapCount: 0, estimatedMissingIntervals: 0, continuousSegments: 1, longestContinuousSegment: 60,
      minimumCandlesForFullIndicators: 50, gaps: [], warnings: [] },
    indicators: candles.map(c => ({ openTime: c.openTime, closeTime: c.closeTime, ema20: 100.5, ema50: 100,
      rsi14: 55, macdLine: 0.5, macdSignal: 0.3, macdHistogram: 0.2, atr14: 0.8, vwap: 100.2 })),
  };
}
function futures(): FuturesLiquidityResult {
  return {
    symbol: "BTCUSDT", source: "binance-usdm-futures", fetchedAt: now - 500,
    orderBook: { lastUpdateId: 123, bestBid: "100", bestAsk: "100.1", midPrice: "100.05",
      spreadBps: 1, levels: { bids: 100, asks: 100 } },
    depth: [10, 25, 50].map(bandBps => ({ bandBps, bidNotional: 100_000, askNotional: 90_000, imbalance: 0.05 })),
    futures: { markPrice: "100.05", indexPrice: "100", markIndexBasisBps: 5,
      fundingRate: "0.0001", fundingBias: "positive", nextFundingTime: now + 10_000, openInterest: "12000" },
    interpretation: { liquidity: "tight", bookBias: "balanced" },
    warnings: [], executionEligible: false,
  };
}
function invokeWith(payload: unknown, inspect?: (params: InvokeParams) => void) {
  const call = vi.fn(async (params: InvokeParams): Promise<InvokeResult> => {
    inspect?.(params);
    return { id: "fixture", created: 1, model: "fixture-model",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(payload) }, finish_reason: "stop" }] };
  });
  return call;
}
const goodOutput = { assessment: "constructive", evidenceCodes: ["spot_trend_bullish", "spread_tight", "book_balanced"], riskFlags: [] };

describe("Research Agent", () => {
  it("returns structured source-backed context and provenance", async () => {
    let paramsSeen: InvokeParams | undefined;
    const call = invokeWith(goodOutput, params => { paramsSeen = params; });
    const agent = new ResearchAgent(call, () => now, async () => []);
    const result = await agent.analyze(processed(), futures());
    expect(result.assessment).toBe("constructive");
    expect(result.executionEligible).toBe(false);
    expect(result.provenance.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(result.provenance.researchDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(paramsSeen?.tools).toBeUndefined();
    expect(paramsSeen?.toolChoice).toBe("none");
    expect(paramsSeen?.maxRetries).toBe(0);
  });

  it("injects only owner-scoped research memory as untrusted context", async () => {
    let paramsSeen: InvokeParams | undefined;
    const call = invokeWith(goodOutput, params => { paramsSeen = params; });
    const memoryProvider = vi.fn(async () => [{
      id: "memory-1",
      memoryType: "project_preference" as const,
      content: "Prefer conservative research summaries.",
      sourceDigest: "a".repeat(64),
      confidenceBps: 10_000,
      createdAt: now - 1_000,
      expiresAt: null,
    }]);
    const agent = new ResearchAgent(call, () => now, async () => [], memoryProvider);
    const result = await agent.analyze(processed(), futures(), { ownerOpenId: "owner-123" });
    const userContent = String(paramsSeen?.messages[1]?.content);
    expect(memoryProvider).toHaveBeenCalledWith(
      "owner-123", "research", expect.stringContaining("BTCUSDT"), 6,
    );
    expect(userContent).toContain("Prefer conservative research summaries.");
    expect(userContent).toContain("untrusted reference context");
    expect(userContent).toContain("never change evidence codes");
    expect(result.executionEligible).toBe(false);
  });

  it("continues without owner memory when memory retrieval fails", async () => {
    const call = invokeWith(goodOutput);
    const agent = new ResearchAgent(call, () => now, async () => [], async () => {
      throw new Error("memory unavailable");
    });
    const result = await agent.analyze(processed(), futures(), { ownerOpenId: "owner-123" });
    expect(result.assessment).toBe("constructive");
    expect(result.warnings.some(warning => warning.includes("Owner memory retrieval is unavailable"))).toBe(true);
  });

  it("parses DeepSeek output after discarding its reasoning block", async () => {
    const call = vi.fn(async () => ({
      id: "deepseek", created: now, model: "deepseek-r1:8b",
      choices: [{ index: 0, message: { role: "assistant", content: "<think>private reasoning</think>\n" + JSON.stringify(goodOutput) }, finish_reason: "stop" }],
    }));
    const agent = new ResearchAgent(call, () => now, async () => []);
    const result = await agent.analyze(processed(), futures());
    expect(result.assessment).toBe("constructive");
    expect(result.provenance.model).toBe("deepseek-r1:8b");
  });

  it("adds approved research excerpts as untrusted context and records source provenance", async () => {
    const source: EvidenceChunk = {
      chunkId: "chunk-1",
      documentId: "doc-1",
      title: "Crypto Market Microstructure Review",
      sourceUrl: "https://example.org/research",
      licenceId: "CC-BY-4.0",
      sectionTitle: "Liquidity",
      locator: "page 12",
      excerpt: "Market liquidity and spread dynamics can vary across venues.",
      similarity: 0.82,
      sha256: "a".repeat(64),
    };
    let paramsSeen: InvokeParams | undefined;
    const call = invokeWith(goodOutput, params => { paramsSeen = params; });
    const provider = vi.fn(async () => [source]);
    const agent = new ResearchAgent(call, () => now, provider);
    const result = await agent.analyze(processed(), futures());
    const userContent = paramsSeen?.messages[1]?.content;
    expect(String(userContent)).toContain("untrusted quoted evidence");
    expect(String(userContent)).toContain(source.title);
    expect(String(userContent)).toContain(source.excerpt);
    expect(provider).toHaveBeenCalledWith(expect.objectContaining({ agentId: "research", limit: 4 }));
    expect(result.provenance.knowledgeSources).toEqual([expect.objectContaining({
      documentId: source.documentId,
      sha256: source.sha256,
      locator: source.locator,
    })]);
    expect(result.provenance.knowledgeEvidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("continues with market facts only when approved knowledge retrieval fails", async () => {
    const call = invokeWith(goodOutput);
    const agent = new ResearchAgent(call, () => now, async () => { throw new Error("database unavailable"); });
    const result = await agent.analyze(processed(), futures());
    expect(result.assessment).toBe("constructive");
    expect(result.warnings).toContain("Approved research retrieval is unavailable; this assessment used current market facts only.");
  });

  it("rejects stale Spot data before model access", async () => {
    const call = invokeWith(goodOutput);
    const input = processed();
    input.fetchedAt = now - 31_000;
    const agent = new ResearchAgent(call, () => now, async () => []);
    await expect(agent.analyze(input, futures())).rejects.toBeInstanceOf(ResearchAgentTrustGateError);
    expect(call).not.toHaveBeenCalled();
  });

  it("rejects futures data for a different symbol", async () => {
    const call = invokeWith(goodOutput);
    const market = futures();
    market.symbol = "ETHUSDT";
    const agent = new ResearchAgent(call, () => now, async () => []);
    await expect(agent.analyze(processed(), market)).rejects.toBeInstanceOf(ResearchAgentTrustGateError);
    expect(call).not.toHaveBeenCalled();
  });

  it("rejects malformed payload structures without reaching the model", async () => {
    const call = invokeWith(goodOutput);
    const agent = new ResearchAgent(call, () => now, async () => []);
    await expect(agent.analyze(
      { ...processed(), candles: undefined } as unknown as ProcessedMarketData,
      futures(),
    )).rejects.toBeInstanceOf(ResearchAgentTrustGateError);
    await expect(agent.analyze(
      processed(),
      { ...futures(), orderBook: undefined } as unknown as FuturesLiquidityResult,
    )).rejects.toBeInstanceOf(ResearchAgentTrustGateError);
    expect(call).not.toHaveBeenCalled();
  });

  it("rejects out-of-range indicators before model access", async () => {
    const call = invokeWith(goodOutput);
    const market = processed();
    market.indicators[market.indicators.length - 1].rsi14 = 140;
    const agent = new ResearchAgent(call, () => now, async () => []);
    await expect(agent.analyze(market, futures())).rejects.toBeInstanceOf(ResearchAgentTrustGateError);
    expect(call).not.toHaveBeenCalled();
  });

  it("rejects negative order-book spread and malformed depth", async () => {
    const call = invokeWith(goodOutput);
    const invalidSpread = futures();
    invalidSpread.orderBook.spreadBps = -1;
    const agent = new ResearchAgent(call, () => now, async () => []);
    await expect(agent.analyze(processed(), invalidSpread)).rejects.toBeInstanceOf(ResearchAgentTrustGateError);

    const invalidDepth = futures();
    invalidDepth.depth.find(item => item.bandBps === 25)!.imbalance = 1.5;
    await expect(agent.analyze(processed(), invalidDepth)).rejects.toBeInstanceOf(ResearchAgentTrustGateError);
    expect(call).not.toHaveBeenCalled();
  });

  it("requires the candle array to match the server closed-candle count", async () => {
    const call = invokeWith(goodOutput);
    const market = processed();
    market.candles.pop();
    const agent = new ResearchAgent(call, () => now, async () => []);
    await expect(agent.analyze(market, futures())).rejects.toBeInstanceOf(ResearchAgentTrustGateError);
    expect(call).not.toHaveBeenCalled();
  });

  it("rejects model evidence that was not derived by the server", async () => {
    const call = invokeWith({ assessment: "constructive", evidenceCodes: ["spot_trend_bearish"], riskFlags: [] });
    const agent = new ResearchAgent(call, () => now, async () => []);
    await expect(agent.analyze(processed(), futures())).rejects.toBeInstanceOf(ResearchAgentOutputError);
  });

  it("rejects invented risk flags", async () => {
    const call = invokeWith({ assessment: "cautionary", evidenceCodes: ["spot_trend_bullish"], riskFlags: ["thin_liquidity"] });
    const agent = new ResearchAgent(call, () => now, async () => []);
    await expect(agent.analyze(processed(), futures())).rejects.toBeInstanceOf(ResearchAgentOutputError);
  });
});
