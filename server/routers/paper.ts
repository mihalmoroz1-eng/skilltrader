import { TRPCError } from "@trpc/server";
import { paperAccountInitializeSchema, paperSignalActionSchema, paperOpenPositionSchema, paperClosePositionSchema } from "@shared/paperExecution";
import { portfolioIntelligenceRequestSchema } from "@shared/portfolioIntelligence";
import { runPortfolioIntelligence, PortfolioIntelligenceInputError } from "../portfolio-intelligence/core/PortfolioIntelligenceEngine";
import { PaperExecutionError } from "../paper-execution/core/PaperExecutionEngine";
import { PaperSignalRevalidationError } from "../paper-execution/core/PaperExecutionService";
import { PaperStateConflictError } from "../paper-execution/core/DrizzlePaperExecutionStore";
import { HistoricalDataRequestError } from "../historical-data/core/HistoricalDataIngestionService";
import { FuturesProviderError } from "../futures-intelligence/providers/BinanceUsdMFuturesProvider";
import { marketDataRateLimiter } from "../market-data/services/MarketDataRateLimiter";
import { historicalDataService, paperExecutionService } from "./deps";
import { protectedProcedure, router } from "../_core/trpc";

export const paperRouter = router({
  initialize: protectedProcedure
    .input(paperAccountInitializeSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await paperExecutionService.initializeAccount(ctx.user.openId, input);
      } catch (error) {
        if (error instanceof PaperExecutionError || error instanceof PaperStateConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        console.error("[PAPER] Account initialization failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "PAPER-счёт временно недоступен." });
      }
    }),
  portfolio: protectedProcedure.query(async ({ ctx }) => {
    try {
      return await paperExecutionService.getPortfolio(ctx.user.openId);
    } catch (error) {
      console.error("[PAPER] Portfolio read failed", error instanceof Error ? error.name : "unknown");
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "PAPER-портфель временно недоступен." });
    }
  }),
  intelligence: protectedProcedure
    .input(portfolioIntelligenceRequestSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Достигнут лимит запросов. Повторите через ${rate.retryAfterSeconds} сек.` });
      }
      try {
        const portfolio = await paperExecutionService.getPortfolio(ctx.user.openId);
        const openPositions = portfolio.positions.filter(position => position.status === "open");
        const symbols = [...new Set([...input.symbols, ...openPositions.map(position => position.symbol)])].sort();
        if (symbols.length > 10) {
          throw new PortfolioIntelligenceInputError("Portfolio analysis supports at most 10 symbols, including open PAPER positions");
        }
        const series = await Promise.all(symbols.map(async symbol => ({
          symbol,
          interval: input.interval,
          candles: await historicalDataService.query({
            symbol, interval: input.interval, startTime: input.startTime, endTime: input.endTime, limit: 5_001,
          }),
        })));
        return runPortfolioIntelligence({
          request: { ...input, symbols },
          series,
          portfolio: {
            account: portfolio.account && typeof portfolio.equity === "string"
              ? { equity: portfolio.equity, maxGrossExposureBps: portfolio.account.maxGrossExposureBps }
              : null,
            positions: openPositions,
            markPrices: portfolio.markToMarketAvailable
              ? Object.fromEntries(Object.entries(portfolio.markPrices ?? {})
                  .filter(([, quote]) => quote.status === "fresh" &&
                    quote.markPrice !== null && quote.fetchedAt !== null && quote.source !== null)
                  .map(([symbol, quote]) => [symbol, {
                    markPrice: quote.markPrice!,
                    fetchedAt: quote.fetchedAt!,
                    source: quote.source!,
                  }])) as Record<string, { markPrice: string; fetchedAt: number; source: string }>
              : null,
            markToMarketAvailable: portfolio.markToMarketAvailable,
          },
          now: Date.now(),
        });
      } catch (error) {
        if (error instanceof PortfolioIntelligenceInputError || error instanceof HistoricalDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        if (error instanceof FuturesProviderError) {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Публичные mark-price данные временно недоступны." });
        }
        console.error("[Portfolio Intelligence] Analysis failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Анализ портфеля или исторических данных временно недоступен." });
      }
    }),
  acceptSignal: protectedProcedure
    .input(paperSignalActionSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много перепроверок сигналов. Повторите позже." });
      try {
        return await paperExecutionService.acceptSignal(ctx.user.openId, input.signalId);
      } catch (error) {
        if (error instanceof PaperSignalRevalidationError) {
          throw new TRPCError({
            code: error.status === "inconclusive" ? "SERVICE_UNAVAILABLE" : "PRECONDITION_FAILED",
            message: error.status === "inconclusive"
              ? "Не удалось подтвердить актуальность сигнала по свежим публичным данным. Попробуйте позже."
              : "Сигнал утратил подтверждение свежими рыночными данными и больше не может быть принят.",
          });
        }
        if (error instanceof PaperStateConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        throw new TRPCError({ code: "BAD_REQUEST", message: "Сигнал нельзя принять в текущем статусе." });
      }
    }),
  dismissSignal: protectedProcedure
    .input(paperSignalActionSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await paperExecutionService.dismissSignal(ctx.user.openId, input.signalId);
      } catch (error) {
        if (error instanceof PaperStateConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        throw new TRPCError({ code: "BAD_REQUEST", message: "Сигнал нельзя отклонить в текущем статусе." });
      }
    }),
  open: protectedProcedure
    .input(paperOpenPositionSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много PAPER-операций. Повторите позже." });
      try {
        return await paperExecutionService.openPosition(ctx.user.openId, input);
      } catch (error) {
        if (error instanceof PaperSignalRevalidationError) {
          throw new TRPCError({
            code: error.status === "inconclusive" ? "SERVICE_UNAVAILABLE" : "PRECONDITION_FAILED",
            message: error.status === "inconclusive"
              ? "Повторная проверка сигнала не завершилась. PAPER-позиция не открыта."
              : "Сигнал больше не соответствует свежим рыночным данным. Кандидат аннулирован, PAPER-позиция не открыта.",
          });
        }
        if (error instanceof PaperStateConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        if (error instanceof PaperExecutionError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
        if (error instanceof FuturesProviderError) {
          if (error.kind === "rate-limit") throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Binance Futures ограничила частоту запросов." });
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Рыночная цена или правила инструмента временно недоступны." });
        }
        console.error("[PAPER] Position open failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось открыть виртуальную PAPER-позицию." });
      }
    }),
  close: protectedProcedure
    .input(paperClosePositionSchema)
    .mutation(async ({ ctx, input }) => {
      const rate = marketDataRateLimiter.consume(ctx.user.openId);
      if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много PAPER-операций. Повторите позже." });
      try {
        return await paperExecutionService.closePosition(ctx.user.openId, input.positionId);
      } catch (error) {
        if (error instanceof PaperStateConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        if (error instanceof PaperExecutionError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
        if (error instanceof FuturesProviderError) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Текущая цена недоступна; позиция не закрыта." });
        console.error("[PAPER] Position close failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось закрыть виртуальную PAPER-позицию." });
      }
    }),
  sync: protectedProcedure.mutation(async ({ ctx }) => {
    const rate = marketDataRateLimiter.consume(ctx.user.openId);
    if (!rate.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много PAPER-операций. Повторите позже." });
    try {
      return await paperExecutionService.syncPositions(ctx.user.openId);
    } catch (error) {
      console.error("[PAPER] Position sync failed", error instanceof Error ? error.name : "unknown");
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось обновить PAPER-позиции." });
    }
  }),
});
