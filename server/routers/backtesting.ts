import { TRPCError } from "@trpc/server";
import { backtestRequestSchema, walkForwardRequestSchema, robustnessRequestSchema, strategyBenchmarkRequestSchema, strategyPortfolioRequestSchema } from "@shared/backtest";
import { historicalLiquidityCoverageRequestSchema } from "@shared/futuresIntelligence";
import { marketRegimeRequestSchema } from "@shared/marketRegime";
import { BacktestInputError, runBacktest, validateBacktestCandleSeries } from "../backtesting/core/BacktestEngine";
import { WalkForwardInputError, runWalkForwardValidation } from "../backtesting/core/WalkForwardValidationEngine";
import { StrategyRobustnessInputError, runStrategyRobustness } from "../backtesting/core/StrategyRobustnessEngine";
import { StrategyBenchmarkInputError, runStrategyBenchmark } from "../backtesting/core/StrategyBenchmarkEngine";
import { StrategyPortfolioInputError, runStrategyPortfolioIntelligence } from "../backtesting/core/StrategyPortfolioIntelligenceEngine";
import { HistoricalOrderBookError } from "../futures-intelligence/core/HistoricalOrderBookService";
import { HistoricalDataRequestError } from "../historical-data/core/HistoricalDataIngestionService";
import { runMarketRegimeAnalysis, MarketRegimeInputError } from "../market-regime/core/MarketRegimeEngine";
import { marketDataRateLimiter } from "../market-data/services/MarketDataRateLimiter";
import { historicalDataService, historicalOrderBookService } from "./deps";
import { protectedProcedure, router } from "../_core/trpc";

export const backtestingRouter = router({
  liquidityCoverage: protectedProcedure
    .input(historicalLiquidityCoverageRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      try {
        const candles = await historicalDataService.query({
          symbol: input.symbol, interval: input.interval,
          startTime: input.startTime, endTime: input.endTime, limit: 50_001,
        });
        if (candles.length > 50_000) throw new BacktestInputError("Liquidity coverage is limited to 50,000 historical candles");
        validateBacktestCandleSeries(candles, input.interval);
        return await historicalOrderBookService.coverage(input.symbol, candles, input.maxAgeMs);
      } catch (error) {
        if (error instanceof HistoricalOrderBookError || error instanceof BacktestInputError ||
            error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Historical Liquidity Coverage] Analysis failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Исторические данные или архив стакана временно недоступны." });
      }
    }),
  run: protectedProcedure
    .input(backtestRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      }
      try {
        const candles = await historicalDataService.query({
          symbol: input.symbol, interval: input.interval,
          startTime: input.startTime, endTime: input.endTime, limit: 50_001,
        });
        if (candles.length > 50_000) {
          throw new BacktestInputError("Backtest is limited to 50,000 historical candles");
        }
        const { equityCurve: internalEquityCurve, ...result } = runBacktest(candles, input);
        void internalEquityCurve;
        return result;
      } catch (error) {
        if (error instanceof BacktestInputError || error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Backtesting] Run failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Исторические данные для тестирования временно недоступны." });
      }
    }),
  benchmark: protectedProcedure
    .input(strategyBenchmarkRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      }
      try {
        const candles = await historicalDataService.query({
          symbol: input.symbol, interval: input.interval,
          startTime: input.startTime, endTime: input.endTime, limit: 50_001,
        });
        if (candles.length > 50_000) {
          throw new StrategyBenchmarkInputError("Strategy benchmark is limited to 50,000 historical candles");
        }
        return runStrategyBenchmark(candles, input);
      } catch (error) {
        if (error instanceof StrategyBenchmarkInputError ||
            error instanceof BacktestInputError ||
            error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Strategy Benchmark] Comparison failed", error instanceof Error ? error.name : "unknown error");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Исторические данные для сравнения стратегий временно недоступны." });
      }
    }),
  walkForward: protectedProcedure
    .input(walkForwardRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      }
      try {
        const candles = await historicalDataService.query({
          symbol: input.symbol, interval: input.interval,
          startTime: input.startTime, endTime: input.endTime, limit: 50_001,
        });
        if (candles.length > 50_000) {
          throw new WalkForwardInputError("Walk-forward is limited to 50,000 historical candles");
        }
        return runWalkForwardValidation(candles, input);
      } catch (error) {
        if (error instanceof WalkForwardInputError || error instanceof BacktestInputError ||
            error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Walk-Forward] Validation failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Исторические данные для Walk-Forward проверки временно недоступны." });
      }
    }),
  strategyPortfolio: protectedProcedure
    .input(strategyPortfolioRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      }
      try {
        const candles = await historicalDataService.query({
          symbol: input.symbol, interval: input.interval,
          startTime: input.startTime, endTime: input.endTime, limit: 50_001,
        });
        if (candles.length > 50_000) {
          throw new StrategyPortfolioInputError("Strategy portfolio intelligence is limited to 50,000 historical candles");
        }
        return runStrategyPortfolioIntelligence(candles, input);
      } catch (error) {
        if (error instanceof StrategyPortfolioInputError || error instanceof WalkForwardInputError ||
            error instanceof BacktestInputError || error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Strategy Portfolio Intelligence] Analysis failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Сравнение стратегий по Walk-Forward окнам временно недоступно." });
      }
    }),
  marketRegime: protectedProcedure
    .input(marketRegimeRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      try {
        const candles = await historicalDataService.query({
          symbol: input.symbol, interval: input.interval,
          startTime: input.startTime, endTime: input.endTime, limit: 50_001,
        });
        if (candles.length > 50_000) throw new MarketRegimeInputError("Market regime analysis is limited to 50,000 candles");
        return runMarketRegimeAnalysis(candles, input);
      } catch (error) {
        if (error instanceof MarketRegimeInputError || error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Market Regime] Analysis failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Исторические данные для определения режима рынка временно недоступны." });
      }
    }),
  robustness: protectedProcedure
    .input(robustnessRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      }
      try {
        const candles = await historicalDataService.query({
          symbol: input.symbol, interval: input.interval,
          startTime: input.startTime, endTime: input.endTime, limit: 50_001,
        });
        if (candles.length > 50_000) {
          throw new StrategyRobustnessInputError("Strategy robustness is limited to 50,000 historical candles");
        }
        return runStrategyRobustness(candles, input);
      } catch (error) {
        if (error instanceof StrategyRobustnessInputError ||
            error instanceof BacktestInputError ||
            error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Strategy Robustness] Analysis failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Исторические данные для проверки устойчивости временно недоступны." });
      }
    }),
});
