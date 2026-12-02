import { TRPCError } from "@trpc/server";
import {
  futuresExecutionSimulationRequestSchema, futuresIntelligenceRequestSchema,
  historicalOrderBookCaptureRequestSchema, historicalOrderBookHistoryRequestSchema,
  historicalOrderBookMatchRequestSchema,
} from "@shared/futuresIntelligence";
import { FuturesProviderError } from "../futures-intelligence/providers/BinanceUsdMFuturesProvider";
import { FuturesLiquidityValidationError } from "../futures-intelligence/core/FuturesLiquidityService";
import { HistoricalOrderBookError } from "../futures-intelligence/core/HistoricalOrderBookService";
import { marketDataRateLimiter } from "../market-data/services/MarketDataRateLimiter";
import { futuresLiquidityService, historicalOrderBookService } from "./deps";
import { protectedProcedure, router } from "../_core/trpc";

export const futuresIntelligenceRouter = router({
  analyze: protectedProcedure
    .input(futuresIntelligenceRequestSchema)
    .query(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      }
      try {
        return await futuresLiquidityService.analyze(input.symbol, input.depthLimit);
      } catch (error) {
        if (error instanceof FuturesLiquidityValidationError) {
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Данные стакана или фьючерсного рынка не прошли проверку." });
        }
        if (error instanceof FuturesProviderError) {
          if (error.kind === "rate-limit") {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Binance Futures ограничила частоту запросов." });
          }
          if (error.kind === "timeout" || error.kind === "network" || (error.status !== undefined && error.status >= 500)) {
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Источник Futures временно недоступен." });
          }
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Источник Futures вернул неподходящий ответ." });
        }
        console.error("[Futures Intelligence] Analysis failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Анализ ликвидности временно недоступен." });
      }
    }),
  captureHistoricalOrderBook: protectedProcedure
    .input(historicalOrderBookCaptureRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      try {
        return await historicalOrderBookService.capture(input.symbol, input.depthLimit);
      } catch (error) {
        if (error instanceof HistoricalOrderBookError || error instanceof FuturesLiquidityValidationError) {
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Снимок стакана не прошёл проверку и не сохранён." });
        }
        if (error instanceof FuturesProviderError) {
          if (error.kind === "rate-limit") throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Binance Futures ограничила частоту запросов." });
          if (error.kind === "timeout" || error.kind === "network" || (error.status !== undefined && error.status >= 500)) {
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Публичный источник Futures временно недоступен." });
          }
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Источник Futures вернул неподходящий снимок." });
        }
        console.error("[Historical Order Book] Capture failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Историческое хранилище стакана временно недоступно." });
      }
    }),
  historicalOrderBook: protectedProcedure
    .input(historicalOrderBookHistoryRequestSchema)
    .query(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      try {
        return await historicalOrderBookService.history(input.symbol, input.startTime, input.endTime, input.limit);
      } catch (error) {
        if (error instanceof HistoricalOrderBookError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        console.error("[Historical Order Book] History query failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Историческое хранилище стакана временно недоступно." });
      }
    }),
  matchHistoricalOrderBook: protectedProcedure
    .input(historicalOrderBookMatchRequestSchema)
    .query(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      try {
        return await historicalOrderBookService.matchAtOrBefore(input.symbol, input.decisionTime, input.maxAgeMs);
      } catch (error) {
        if (error instanceof HistoricalOrderBookError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        console.error("[Historical Order Book] Causal match failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Исторический снимок стакана не прошёл проверку." });
      }
    }),
  simulateExecution: protectedProcedure
    .input(futuresExecutionSimulationRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      }
      try {
        return await futuresLiquidityService.simulateExecution(
          input.symbol, input.requestedNotionalUsd, input.depthLimit,
        );
      } catch (error) {
        if (error instanceof FuturesLiquidityValidationError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Снимок стакана устарел или не прошёл проверку; оценка исполнения остановлена." });
        }
        if (error instanceof FuturesProviderError) {
          if (error.kind === "rate-limit") {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Binance Futures ограничила частоту запросов." });
          }
          if (error.kind === "timeout" || error.kind === "network" || (error.status !== undefined && error.status >= 500)) {
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Источник Futures временно недоступен." });
          }
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Источник Futures вернул неподходящий ответ." });
        }
        console.error("[Futures Execution Simulation] Failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Симуляция исполнения временно недоступна." });
      }
    }),
});
