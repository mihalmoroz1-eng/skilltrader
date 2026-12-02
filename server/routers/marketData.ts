import { TRPCError } from "@trpc/server";
import { marketDataRequestSchema } from "@shared/marketData";
import { MarketDataNormalizationError } from "../market-data/core/MarketDataNormalizer";
import { MarketDataValidationError } from "../market-data/core/MarketDataValidator";
import { MarketDataProcessingError, processMarketData } from "../market-data/core/MarketDataProcessor";
import { MarketDataRequestError } from "../market-data/services/MarketDataService";
import { MarketDataProviderError } from "../market-data/providers/BinanceSpotProvider";
import { marketDataRateLimiter } from "../market-data/services/MarketDataRateLimiter";
import { marketDataServices } from "./deps";
import { protectedProcedure, router } from "../_core/trpc";

export const marketDataRouter = router({
  candles: protectedProcedure
    .input(marketDataRequestSchema)
    .query(async ({ ctx, input }) => {
      const limit = marketDataRateLimiter.consume(ctx.user.openId);
      if (!limit.allowed) {
        const scopeText = limit.scope === "capacity"
          ? "Сервис временно ограничил новые пользовательские сессии."
          : "Достигнут лимит запросов рыночных данных.";
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `${scopeText} Повторите запрос через ${limit.retryAfterSeconds} сек.`,
        });
      }

      try {
        return await marketDataServices[input.exchange].getCandles(input.symbol, input.interval, input.limit);
      } catch (error) {
        if (error instanceof MarketDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Параметры запроса рыночных данных некорректны." });
        }
        if (error instanceof MarketDataProviderError) {
          if (error.kind === "rate-limit") {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Биржа ограничила частоту запросов. Повторите позже." });
          }
          if (error.kind === "invalid-request" || error.status === 400 || error.status === 404 || error.status === 422) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Биржа не приняла запрошенный торговый символ или интервал." });
          }
          if (error.kind === "timeout" || error.kind === "network" || (error.status !== undefined && error.status >= 500)) {
            console.warn("[Market Data] Provider temporarily unavailable", error.kind, error.status ?? "no-status");
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Источник рыночных данных временно недоступен." });
          }
          console.error("[Market Data] Provider response rejected", error.kind, error.status ?? "no-status");
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Источник рыночных данных вернул неподходящий ответ." });
        }
        if (error instanceof MarketDataNormalizationError || error instanceof MarketDataValidationError) {
          console.error("[Market Data] Invalid provider payload", error.name);
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Источник рыночных данных вернул некорректные данные." });
        }
        console.error("[Market Data] Request failed", error instanceof Error ? error.name : "unknown error");
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Не удалось получить рыночные данные." });
      }
    }),
  analysis: protectedProcedure
    .input(marketDataRequestSchema)
    .query(async ({ ctx, input }) => {
      const limit = marketDataRateLimiter.consume(ctx.user.openId);
      if (!limit.allowed) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `Достигнут лимит запросов рыночных данных. Повторите запрос через ${limit.retryAfterSeconds} сек.`,
        });
      }

      try {
        const snapshot = await marketDataServices[input.exchange].getCandles(input.symbol, input.interval, input.limit);
        return processMarketData(snapshot);
      } catch (error) {
        if (error instanceof MarketDataProviderError && error.kind === "rate-limit") {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Биржа ограничила частоту запросов. Повторите позже." });
        }
        if (error instanceof MarketDataProviderError && (error.kind === "timeout" || error.kind === "network" || (error.status !== undefined && error.status >= 500))) {
          console.warn("[Market Data] Analysis provider temporarily unavailable", error.kind, error.status ?? "no-status");
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Источник рыночных данных временно недоступен." });
        }
        if (error instanceof MarketDataProviderError &&
            (error.kind === "invalid-request" || error.status === 400 || error.status === 404 || error.status === 422)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Биржа не приняла запрошенный торговый символ или интервал." });
        }
        if (
          error instanceof MarketDataRequestError ||
          error instanceof MarketDataProviderError ||
          error instanceof MarketDataNormalizationError ||
          error instanceof MarketDataValidationError ||
          error instanceof MarketDataProcessingError
        ) {
          console.error("[Market Data] Analysis rejected", error.name);
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Данные не прошли проверку для расчёта технических индикаторов." });
        }
        console.error("[Market Data] Analysis failed", error instanceof Error ? error.name : "unknown error");
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Не удалось рассчитать технические индикаторы." });
      }
    }),
});
