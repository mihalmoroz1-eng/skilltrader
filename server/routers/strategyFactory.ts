import { TRPCError } from "@trpc/server";
import { strategyFactoryEvaluationRequestSchema, strategyFactoryRequestSchema } from "@shared/strategyFactory";
import { assertLLMConfigured, LlmConfigurationError, LlmInvocationError } from "../_core/llm";
import { StrategyFactoryAgentCallError, StrategyFactoryAgentOutputError } from "../strategy-factory/core/StrategyFactoryAgent";
import { evaluateStrategyDraft, StrategyFactoryEvaluationInputError } from "../strategy-factory/core/StrategyFactoryEvaluationEngine";
import { BacktestInputError } from "../backtesting/core/BacktestEngine";
import { WalkForwardInputError } from "../backtesting/core/WalkForwardValidationEngine";
import { StrategyBenchmarkInputError } from "../backtesting/core/StrategyBenchmarkEngine";
import { HistoricalDataRequestError } from "../historical-data/core/HistoricalDataIngestionService";
import { marketDataRateLimiter } from "../market-data/services/MarketDataRateLimiter";
import { historicalDataService, strategyFactoryAgent, strategyFactoryRateLimiter } from "./deps";
import { protectedProcedure, router } from "../_core/trpc";

export const strategyFactoryRouter = router({
  evaluate: protectedProcedure
    .input(strategyFactoryEvaluationRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `Достигнут лимит исследовательских запросов. Повторите через ${rate.retryAfterSeconds} сек.`,
        });
      }

      try {
        const candles = await historicalDataService.query({
          symbol: input.execution.symbol,
          interval: input.execution.interval,
          startTime: input.execution.startTime,
          endTime: input.execution.endTime,
          limit: 50_001,
        });
        if (candles.length > 50_000) {
          throw new StrategyFactoryEvaluationInputError("Strategy evaluation is limited to 50,000 historical candles");
        }
        return evaluateStrategyDraft(candles, input);
      } catch (error) {
        if (error instanceof StrategyFactoryEvaluationInputError ||
            error instanceof BacktestInputError ||
            error instanceof WalkForwardInputError ||
            error instanceof StrategyBenchmarkInputError ||
            error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Strategy Factory] Evaluation failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message: "Историческая оценка стратегии временно недоступна.",
        });
      }
    }),
  propose: protectedProcedure
    .input(strategyFactoryRequestSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        assertLLMConfigured();
      } catch (error) {
        if (error instanceof LlmConfigurationError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Служебная конфигурация AI требует проверки владельцем проекта." });
        }
        throw error;
      }

      const rate = strategyFactoryRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        const message = rate.scope === "day"
          ? "Дневной лимит генерации стратегий достигнут."
          : rate.scope === "capacity"
            ? "Сервис временно ограничил новые пользовательские сессии."
            : "Слишком часто запускается генерация стратегий.";
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `${message} Повторите через ${rate.retryAfterSeconds} сек.`,
        });
      }

      try {
        return await strategyFactoryAgent.propose(input, { ownerOpenId: ctx.user.openId });
      } catch (error) {
        if (error instanceof StrategyFactoryAgentOutputError) {
          throw new TRPCError({
            code: "BAD_GATEWAY",
            message: "AI Strategy Author вернул неподдерживаемую спецификацию. Черновик отклонён.",
          });
        }
        if (error instanceof StrategyFactoryAgentCallError) {
          if (error.cause instanceof LlmInvocationError && error.cause.status === 429) {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Поставщик AI ограничил частоту запросов." });
          }
          if (error.cause instanceof LlmConfigurationError) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Служебная конфигурация AI требует проверки владельцем проекта." });
          }
          console.warn("[Strategy Factory] Model call failed", error.cause instanceof Error ? error.cause.name : "unknown");
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Strategy Author временно недоступен." });
        }
        console.error("[Strategy Factory] Proposal failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Не удалось сформировать черновик стратегии." });
      }
    }),
});
