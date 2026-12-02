import { TRPCError } from "@trpc/server";
import { researchAgentRequestSchema } from "@shared/researchAgent";
import { LlmInvocationError } from "../_core/llm";
import { MarketDataNormalizationError } from "../market-data/core/MarketDataNormalizer";
import { MarketDataValidationError } from "../market-data/core/MarketDataValidator";
import { MarketDataProcessingError, processMarketData } from "../market-data/core/MarketDataProcessor";
import { MarketDataProviderError } from "../market-data/providers/BinanceSpotProvider";
import { marketIntelligenceRateLimiter } from "../market-intelligence/core/MarketIntelligenceRateLimiter";
import { MarketIntelligenceTrustGateError } from "../market-intelligence/core/MarketIntelligenceOrchestrator";
import { FuturesProviderError } from "../futures-intelligence/providers/BinanceUsdMFuturesProvider";
import { FuturesLiquidityValidationError } from "../futures-intelligence/core/FuturesLiquidityService";
import { ResearchAgentCallError, ResearchAgentOutputError, ResearchAgentTrustGateError } from "../research-agent/core/ResearchAgent";
import { marketDataService, futuresLiquidityService, researchAgent } from "./deps";
import { protectedProcedure, router } from "../_core/trpc";

export const researchAgentRouter = router({
  analyze: protectedProcedure
    .input(researchAgentRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketIntelligenceRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `Достигнут лимит исследовательских запусков. Повторите через ${rate.retryAfterSeconds} сек.`,
        });
      }
      try {
        const snapshot = await marketDataService.getCandles(input.symbol, input.interval, input.limit);
        const processed = processMarketData(snapshot);
        const futures = await futuresLiquidityService.analyze(input.symbol, 100);
        return await researchAgent.analyze(processed, futures, { ownerOpenId: ctx.user.openId });
      } catch (error) {
        if (error instanceof ResearchAgentTrustGateError || error instanceof MarketIntelligenceTrustGateError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Источники данных не прошли проверку свежести или качества. Исследование остановлено." });
        }
        if (error instanceof ResearchAgentOutputError || error instanceof MarketDataNormalizationError ||
            error instanceof MarketDataValidationError || error instanceof MarketDataProcessingError ||
            error instanceof FuturesLiquidityValidationError) {
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Данные или структурированный результат исследования не прошли проверку." });
        }
        if (error instanceof ResearchAgentCallError) {
          if (error.cause instanceof LlmInvocationError && error.cause.status === 429) {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Поставщик AI ограничил частоту запросов." });
          }
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Research Agent временно недоступен." });
        }
        if (error instanceof FuturesProviderError || error instanceof MarketDataProviderError) {
          if (error.kind === "rate-limit") {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Источник рыночных данных ограничил частоту запросов." });
          }
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Один из публичных источников временно недоступен." });
        }
        console.error("[Research Agent] Run failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Не удалось завершить исследовательский анализ." });
      }
    }),
});
