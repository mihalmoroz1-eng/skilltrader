import { TRPCError } from "@trpc/server";
import { marketIntelligenceRequestSchema } from "@shared/marketIntelligence";
import { assertLLMConfigured, LlmConfigurationError, LlmInvocationError } from "../_core/llm";
import { MarketDataNormalizationError } from "../market-data/core/MarketDataNormalizer";
import { MarketDataValidationError } from "../market-data/core/MarketDataValidator";
import { MarketDataProcessingError, processMarketData } from "../market-data/core/MarketDataProcessor";
import { MarketDataRequestError } from "../market-data/services/MarketDataService";
import { MarketDataProviderError } from "../market-data/providers/BinanceSpotProvider";
import { marketIntelligenceRateLimiter } from "../market-intelligence/core/MarketIntelligenceRateLimiter";
import { MarketIntelligenceAgentCallError, MarketIntelligenceAgentOutputError, MarketIntelligenceTrustGateError } from "../market-intelligence/core/MarketIntelligenceOrchestrator";
import { validateSignalCandidate } from "../signal-validation/core/SignalValidationEngine";
import { applyMultiTimeframeSignalGate, evaluateMultiTimeframeSignalGate, getHigherConfirmationIntervals } from "../signal-validation/core/MultiTimeframeSignalGate";
import { agentBrainStore } from "../agent-control/AgentBrainStore";
import { marketDataServices, marketIntelligenceOrchestrator, paperExecutionService } from "./deps";
import { protectedProcedure, router } from "../_core/trpc";

export const marketIntelligenceRouter = router({
  analyze: protectedProcedure
    .input(marketIntelligenceRequestSchema)
    .query(async ({ ctx, input }) => {
      try {
        assertLLMConfigured();
      } catch (error) {
        if (error instanceof LlmConfigurationError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Служебная конфигурация AI требует проверки владельцем проекта." });
        }
        throw error;
      }

      const limit = marketIntelligenceRateLimiter.consume(ctx.user.openId);
      if (!limit.allowed) {
        const retryMessage = limit.scope === "day"
          ? "Дневной лимит мультиагентного анализа достигнут."
          : limit.scope === "capacity"
            ? "Сервис временно ограничил новые пользовательские сессии."
            : "Слишком много запусков мультиагентного анализа.";
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `${retryMessage} Повторите запрос через ${limit.retryAfterSeconds} сек.`,
        });
      }

      try {
        const snapshot = await marketDataServices[input.exchange].getCandles(input.symbol, input.interval, input.limit);
        const processed = processMarketData(snapshot);
        const analysis = await marketIntelligenceOrchestrator.analyze(processed, {
          includeBullBearDebate: input.includeBullBearDebate,
          ownerOpenId: ctx.user.openId,
        });
        let agentMissionLogStored = false;
        try {
          await agentBrainStore.recordCompletedRun(
            ctx.user.openId,
            analysis.runId,
            analysis.agentMissions,
          );
          agentMissionLogStored = true;
        } catch (error) {
          // AI analysis remains usable when the optional audit store is not yet migrated.
          console.warn("[AI Brain] Completed mission log was not persisted", error instanceof Error ? error.name : "unknown");
        }
        const primaryValidation = validateSignalCandidate(analysis);
        const confirmationIntervals = getHigherConfirmationIntervals(input.interval);
        const confirmationSnapshots = await Promise.all(
          confirmationIntervals.map(interval => marketDataServices[input.exchange].getCandles(input.symbol, interval, 100)),
        );
        const confirmationProcessed = confirmationSnapshots.map(snapshot => processMarketData(snapshot));
        const multiTimeframe = evaluateMultiTimeframeSignalGate(
          primaryValidation.candidate?.direction ?? null,
          confirmationProcessed,
        );
        const signalValidation = applyMultiTimeframeSignalGate(primaryValidation, multiTimeframe);
        let paperReviewRecordStored = false;
        try {
          // Every trusted validation refreshes the server-side review lifecycle:
          // older pending/accepted candidates for this symbol/interval are expired or superseded.
          paperReviewRecordStored = await paperExecutionService.recordSignalReview(ctx.user.openId, signalValidation);
        } catch (error) {
          console.warn("[PAPER] Could not persist signal validation lifecycle", error instanceof Error ? error.name : "unknown");
        }
        return { ...analysis, signalValidation, multiTimeframe, paperReviewRecordStored, agentMissionLogStored };
      } catch (error) {
        if (error instanceof MarketIntelligenceTrustGateError) {
          console.info("[Market Intelligence] Trust gate blocked the run", error.reason);
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Рыночные данные пока не прошли требования качества или свежести. Анализ не запускался.",
          });
        }
        if (error instanceof MarketIntelligenceAgentOutputError) {
          console.warn("[Market Intelligence] Agent output rejected", error.agent);
          throw new TRPCError({
            code: "BAD_GATEWAY",
            message: "Один из AI-агентов вернул неподходящий структурированный результат. Анализ остановлен.",
          });
        }
        if (error instanceof MarketIntelligenceAgentCallError) {
          if (error.cause instanceof LlmConfigurationError) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Служебная конфигурация AI требует проверки владельцем проекта." });
          }
          if (error.cause instanceof LlmInvocationError) {
            const upstream = error.cause;
            if (upstream.status === 429) {
              throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Поставщик AI ограничил частоту запросов. Повторите позже." });
            }
            console.warn("[Market Intelligence] Agent model call failed", error.agent, upstream.status, upstream.upstreamCode ?? "unknown");
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Один из AI-агентов временно недоступен. Частичный анализ не показан." });
          }
          console.warn("[Market Intelligence] Agent execution failed", error.agent);
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось завершить все этапы мультиагентного анализа." });
        }
        if (error instanceof MarketDataRequestError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Параметры запроса рыночных данных некорректны." });
        }
        if (error instanceof MarketDataProviderError) {
          if (error.kind === "rate-limit") {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Биржа ограничила частоту запросов. Повторите позже." });
          }
          if (error.kind === "timeout" || error.kind === "network" || (error.status !== undefined && error.status >= 500)) {
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Источник рыночных данных временно недоступен." });
          }
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Источник рыночных данных вернул неподходящий ответ." });
        }
        if (error instanceof MarketDataNormalizationError || error instanceof MarketDataValidationError || error instanceof MarketDataProcessingError) {
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Данные не прошли проверку перед AI-анализом." });
        }
        console.error("[Market Intelligence] Run failed", error instanceof Error ? error.name : "unknown error");
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Не удалось завершить мультиагентный анализ." });
      }
    }),
});
