import { TRPCError } from "@trpc/server";
import { historicalDataRangeSchema, historicalDataQuerySchema } from "@shared/historicalData";
import { HistoricalDataRequestError } from "../historical-data/core/HistoricalDataIngestionService";
import { MarketDataProviderError } from "../market-data/providers/BinanceSpotProvider";
import { marketDataRateLimiter } from "../market-data/services/MarketDataRateLimiter";
import { historicalDataService } from "./deps";
import { protectedProcedure, router } from "../_core/trpc";

export const historicalDataRouter = router({
  ingest: protectedProcedure
    .input(historicalDataRangeSchema)
    .mutation(async ({ ctx, input }) => {
      const limit = marketDataRateLimiter.consume(ctx.user.openId);
      if (!limit.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${limit.retryAfterSeconds} сек.` });
      }
      try {
        return await historicalDataService.ingest(input);
      } catch (error) {
        if (error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        if (error instanceof MarketDataProviderError) {
          if (error.kind === "rate-limit") throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Binance ограничила частоту запросов." });
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Не удалось получить исторические данные от Binance." });
        }
        console.error("[Historical Data] Ingestion failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Историческое хранилище временно недоступно." });
      }
    }),
  candles: protectedProcedure
    .input(historicalDataQuerySchema)
    .query(async ({ ctx, input }) => {
      const limit = marketDataRateLimiter.consume(ctx.user.openId);
      if (!limit.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${limit.retryAfterSeconds} сек.` });
      }
      try {
        return await historicalDataService.query(input);
      } catch (error) {
        if (error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        console.error("[Historical Data] Query failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Историческое хранилище временно недоступно." });
      }
    }),
});
