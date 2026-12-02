import { ADMIN_SESSION_TTL_MS, COOKIE_NAME } from "@shared/const";
import { z } from "zod";
import { verifyAdminCredentials } from "./_core/adminAuth";
import { ENV } from "./_core/env";
import { AdminMfaAlreadyEnabledError, adminMfaStore } from "./adminMfaStore";
import {
  consumeAdminAccountLoginAttempt,
  consumeAdminMfaVerificationAttempt,
  resetAdminAccountLoginAttempts,
  resetAdminMfaVerificationAttempts,
} from "./adminLoginAttempts";
import { sdk } from "./_core/sdk";
import { traderAssistantInputSchema } from "@shared/traderAssistant";
import { marketDataRequestSchema } from "@shared/marketData";
import { marketIntelligenceRequestSchema } from "@shared/marketIntelligence";
import { TRPCError } from "@trpc/server";
import { assertLLMConfigured, LlmConfigurationError, LlmInvocationError } from "./_core/llm";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { askTraderAssistant, TraderAssistantPipelineOutputError, traderAssistantRateLimiter } from "./traderAssistant";
import { BinanceSpotProvider, MarketDataProviderError } from "./market-data/providers/BinanceSpotProvider";
import { OkxSpotProvider } from "./market-data/providers/OkxSpotProvider";
import { BybitSpotProvider } from "./market-data/providers/BybitSpotProvider";
import { KucoinSpotProvider } from "./market-data/providers/KucoinSpotProvider";
import { MarketDataNormalizationError } from "./market-data/core/MarketDataNormalizer";
import { MarketDataValidationError } from "./market-data/core/MarketDataValidator";
import { MarketDataProcessingError, processMarketData } from "./market-data/core/MarketDataProcessor";
import { MarketDataRequestError, MarketDataService } from "./market-data/services/MarketDataService";
import { marketDataRateLimiter } from "./market-data/services/MarketDataRateLimiter";
import { MarketIntelligenceOrchestrator, MarketIntelligenceAgentCallError, MarketIntelligenceAgentOutputError, MarketIntelligenceTrustGateError } from "./market-intelligence/core/MarketIntelligenceOrchestrator";
import { MarketIntelligenceRateLimiter, marketIntelligenceRateLimiter } from "./market-intelligence/core/MarketIntelligenceRateLimiter";
import { validateSignalCandidate } from "./signal-validation/core/SignalValidationEngine";
import { applyMultiTimeframeSignalGate, evaluateMultiTimeframeSignalGate, getHigherConfirmationIntervals } from "./signal-validation/core/MultiTimeframeSignalGate";
import { historicalDataRangeSchema, historicalDataQuerySchema } from "@shared/historicalData";
import { BinanceSpotHistoricalProvider } from "./historical-data/providers/BinanceSpotHistoricalProvider";
import { DrizzleHistoricalCandleStore } from "./historical-data/core/DrizzleHistoricalCandleStore";
import { HistoricalDataIngestionService, HistoricalDataRequestError } from "./historical-data/core/HistoricalDataIngestionService";
import { backtestRequestSchema, walkForwardRequestSchema, robustnessRequestSchema, strategyBenchmarkRequestSchema, strategyPortfolioRequestSchema } from "@shared/backtest";
import { BacktestInputError, runBacktest, validateBacktestCandleSeries } from "./backtesting/core/BacktestEngine";
import { WalkForwardInputError, runWalkForwardValidation } from "./backtesting/core/WalkForwardValidationEngine";
import { StrategyRobustnessInputError, runStrategyRobustness } from "./backtesting/core/StrategyRobustnessEngine";
import { StrategyBenchmarkInputError, runStrategyBenchmark } from "./backtesting/core/StrategyBenchmarkEngine";
import { StrategyPortfolioInputError, runStrategyPortfolioIntelligence } from "./backtesting/core/StrategyPortfolioIntelligenceEngine";
import {
  futuresExecutionSimulationRequestSchema, futuresIntelligenceRequestSchema,
  historicalOrderBookCaptureRequestSchema, historicalOrderBookHistoryRequestSchema,
  historicalOrderBookMatchRequestSchema, historicalLiquidityCoverageRequestSchema,
} from "@shared/futuresIntelligence";
import { BinanceUsdMFuturesProvider, FuturesProviderError } from "./futures-intelligence/providers/BinanceUsdMFuturesProvider";
import { FuturesLiquidityService, FuturesLiquidityValidationError } from "./futures-intelligence/core/FuturesLiquidityService";
import { HistoricalOrderBookService, HistoricalOrderBookError } from "./futures-intelligence/core/HistoricalOrderBookService";
import { DrizzleHistoricalOrderBookStore } from "./futures-intelligence/core/DrizzleHistoricalOrderBookStore";
import { researchAgentRequestSchema } from "@shared/researchAgent";
import { strategyFactoryEvaluationRequestSchema, strategyFactoryRequestSchema } from "@shared/strategyFactory";
import { StrategyFactoryAgent, StrategyFactoryAgentCallError, StrategyFactoryAgentOutputError } from "./strategy-factory/core/StrategyFactoryAgent";
import { evaluateStrategyDraft, StrategyFactoryEvaluationInputError } from "./strategy-factory/core/StrategyFactoryEvaluationEngine";
import { ResearchAgent, ResearchAgentCallError, ResearchAgentOutputError, ResearchAgentTrustGateError } from "./research-agent/core/ResearchAgent";
import { paperAccountInitializeSchema, paperSignalActionSchema, paperOpenPositionSchema, paperClosePositionSchema } from "@shared/paperExecution";
import { portfolioIntelligenceRequestSchema } from "@shared/portfolioIntelligence";
import { runPortfolioIntelligence, PortfolioIntelligenceInputError } from "./portfolio-intelligence/core/PortfolioIntelligenceEngine";
import { PaperExecutionService, PaperSignalRevalidationError } from "./paper-execution/core/PaperExecutionService";
import {
  PublicSpotPaperSignalRevalidator,
  type PaperSignalMarketDataProvider,
  type PaperSignalMarketDataSource,
} from "./paper-execution/core/PaperSignalRevalidator";
import { DrizzlePaperExecutionStore, PaperStateConflictError } from "./paper-execution/core/DrizzlePaperExecutionStore";
import { PaperExecutionError } from "./paper-execution/core/PaperExecutionEngine";
import { BinanceUsdMInstrumentRulesProvider } from "./paper-execution/providers/BinanceUsdMInstrumentRulesProvider";
import { marketRegimeRequestSchema } from "@shared/marketRegime";
import { runMarketRegimeAnalysis, MarketRegimeInputError } from "./market-regime/core/MarketRegimeEngine";
import {
  agentMemoryArchiveSchema,
  agentMemoryCreateSchema,
  agentMemoryListSchema,
  agentMissionListSchema,
} from "@shared/agentMemory";
import { agentBrainStore } from "./agent-control/AgentBrainStore";
import {
  agentDecisionListSchema,
  agentDecisionOwnerActionSchema,
  agentDecisionProposalCreateSchema,
} from "@shared/agentDecisions";
import { agentDecisionStore } from "./agent-control/AgentDecisionStore";


const marketDataService = new MarketDataService(new BinanceSpotProvider());
const marketDataServices = {
  binance: marketDataService,
  okx: new MarketDataService(new OkxSpotProvider()),
  bybit: new MarketDataService(new BybitSpotProvider()),
  kucoin: new MarketDataService(new KucoinSpotProvider()),
};
const paperSignalMarketDataProvider: PaperSignalMarketDataProvider = {
  getCandles(source: PaperSignalMarketDataSource, symbol, interval, limit) {
    const serviceBySource: Record<PaperSignalMarketDataSource, MarketDataService> = {
      "binance-spot": marketDataServices.binance,
      "okx-spot": marketDataServices.okx,
      "bybit-spot": marketDataServices.bybit,
      "kucoin-spot": marketDataServices.kucoin,
    };
    return serviceBySource[source].getCandles(symbol, interval, limit);
  },
};
const historicalDataService = new HistoricalDataIngestionService(
  new BinanceSpotHistoricalProvider(), new DrizzleHistoricalCandleStore(),
);
const marketIntelligenceOrchestrator = new MarketIntelligenceOrchestrator();
const futuresProvider = new BinanceUsdMFuturesProvider();
const futuresLiquidityService = new FuturesLiquidityService(futuresProvider);
const historicalOrderBookService = new HistoricalOrderBookService(
  futuresProvider, futuresLiquidityService, new DrizzleHistoricalOrderBookStore(),
);
const researchAgent = new ResearchAgent();
const strategyFactoryAgent = new StrategyFactoryAgent();
const strategyFactoryRateLimiter = new MarketIntelligenceRateLimiter(1, 5);
const paperExecutionService = new PaperExecutionService(
  new DrizzlePaperExecutionStore(),
  new BinanceUsdMInstrumentRulesProvider(),
  new BinanceUsdMFuturesProvider(),
  Date.now,
  new PublicSpotPaperSignalRevalidator(paperSignalMarketDataProvider),
);

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    login: publicProcedure
      .input(z.object({
        email: z.string().trim().email().max(320),
        password: z.string().min(1).max(256),
      }))
      .mutation(async ({ ctx, input }) => {
        const loginSourceAddress = ctx.req.ip ?? ctx.req.socket.remoteAddress ?? "unknown";
        let withinSourceLimit: boolean;
        try {
          withinSourceLimit = await consumeAdminAccountLoginAttempt(loginSourceAddress);
        } catch {
          console.error(JSON.stringify({ event: "admin_login_limiter_unavailable", timestamp: new Date().toISOString() }));
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: "Вход временно недоступен: ограничитель попыток не отвечает.",
          });
        }
        if (!withinSourceLimit) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много попыток с этого сетевого адреса. Повторите через 15 минут." });
        }
        const valid = await verifyAdminCredentials(input.email, input.password);
        if (!valid) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Неверный email или пароль." });
        }
        try {
          await resetAdminAccountLoginAttempts(loginSourceAddress);
        } catch {
          console.error(JSON.stringify({ event: "admin_login_limiter_reset_failed", timestamp: new Date().toISOString() }));
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Вход временно недоступен: не удалось обновить состояние ограничителя." });
        }
        const email = input.email.trim().toLowerCase();
        let mfaStatus: { configured: boolean; enabled: boolean };
        try {
          mfaStatus = await adminMfaStore.status();
        } catch {
          console.error(JSON.stringify({ event: "admin_mfa_status_unavailable", timestamp: new Date().toISOString() }));
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: "Вход временно недоступен: хранилище MFA не отвечает.",
          });
        }
        if (mfaStatus.enabled) {
          try {
            const challenge = await adminMfaStore.createLoginChallenge();
            return { success: false as const, mfaRequired: true as const, challengeToken: challenge.token };
          } catch {
            console.error(JSON.stringify({ event: "admin_mfa_challenge_create_failed", timestamp: new Date().toISOString() }));
            throw new TRPCError({
              code: "SERVICE_UNAVAILABLE",
              message: "Не удалось создать запрос второго фактора. Повторите вход.",
            });
          }
        }

        let token: string;
        try {
          token = await sdk.createAdminSessionToken(email);
        } catch {
          console.error(JSON.stringify({ event: "admin_session_create_failed", timestamp: new Date().toISOString() }));
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: "Вход временно недоступен: хранилище сессий не отвечает.",
          });
        }
        ctx.res.cookie(COOKIE_NAME, token, {
          ...getSessionCookieOptions(ctx.req),
          maxAge: ADMIN_SESSION_TTL_MS,
        });
        console.info(JSON.stringify({ event: "admin_login_succeeded", timestamp: new Date().toISOString() }));
        return { success: true as const };
      }),
    verifyMfaLogin: publicProcedure
      .input(z.object({
        challengeToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
        code: z.string().regex(/^(?:\d{6}|[A-Fa-f0-9]{32})$/u),
      }))
      .mutation(async ({ ctx, input }) => {
        let withinLimit: boolean;
        try {
          withinLimit = await consumeAdminMfaVerificationAttempt(input.challengeToken);
        } catch {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Проверка второго фактора временно недоступна." });
        }
        if (!withinLimit) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много попыток. Повторите через 15 минут." });
        }

        let accepted: boolean;
        try {
          accepted = await adminMfaStore.verifyLoginChallenge(input.challengeToken, input.code);
        } catch {
          console.error(JSON.stringify({ event: "admin_mfa_verification_unavailable", timestamp: new Date().toISOString() }));
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Хранилище второго фактора временно недоступно." });
        }
        if (!accepted) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Неверный или просроченный код подтверждения." });
        }

        let token: string;
        try {
          token = await sdk.createAdminSessionToken(ENV.adminEmail, { mfaVerified: true });
          await resetAdminMfaVerificationAttempts(input.challengeToken);
        } catch {
          console.error(JSON.stringify({ event: "admin_mfa_session_create_failed", timestamp: new Date().toISOString() }));
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось создать защищённую сессию. Повторите вход." });
        }
        ctx.res.cookie(COOKIE_NAME, token, {
          ...getSessionCookieOptions(ctx.req),
          maxAge: ADMIN_SESSION_TTL_MS,
        });
        console.info(JSON.stringify({ event: "admin_login_succeeded", mfa: true, timestamp: new Date().toISOString() }));
        return { success: true as const };
      }),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      try {
        await sdk.revokeAdminSessionFromRequest(ctx.req);
      } catch {
        // Clear the browser cookie even when the revocation store is unavailable,
        // but do not claim server-side logout succeeded.
        ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
        console.error(JSON.stringify({ event: "admin_logout_revocation_failed", timestamp: new Date().toISOString() }));
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message: "Не удалось отозвать серверную сессию. Повторите выход после восстановления базы данных.",
        });
      }
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      console.info(JSON.stringify({ event: "admin_logout", timestamp: new Date().toISOString() }));
      return {
        success: true,
      } as const;
    }),
  }),

  mfa: router({
    status: adminProcedure.query(async () => {
      try {
        return await adminMfaStore.status();
      } catch {
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Состояние MFA временно недоступно." });
      }
    }),
    beginEnrollment: adminProcedure
      .input(z.object({ password: z.string().min(1).max(256) }))
      .mutation(async ({ ctx, input }) => {
        const mfaSetupSource = ctx.user.openId + ":" + (ctx.req.socket.remoteAddress ?? "unknown");
        let withinLimit: boolean;
        try {
          withinLimit = await consumeAdminAccountLoginAttempt(mfaSetupSource);
        } catch {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Ограничитель попыток MFA временно недоступен." });
        }
        if (!withinLimit) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много попыток. Повторите через 15 минут." });
        }
        const passwordValid = await verifyAdminCredentials(ctx.user.email ?? ENV.adminEmail, input.password);
        if (!passwordValid) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Повторная проверка владельца не пройдена." });
        }
        try {
          const enrollment = await adminMfaStore.beginEnrollment(ctx.user.email ?? ENV.adminEmail);
          await resetAdminAccountLoginAttempts(mfaSetupSource);
          return enrollment;
        } catch (error) {
          if (error instanceof AdminMfaAlreadyEnabledError) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "MFA уже включена. Безопасная ротация второго фактора пока не поддерживается." });
          }
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось подготовить настройку MFA. Проверьте конфигурацию шифрования и БД." });
        }
      }),
    generateRecoveryCodes: adminProcedure
      .input(z.object({
        password: z.string().min(1).max(256),
        code: z.string().regex(/^\d{6}$/u),
      }))
      .mutation(async ({ ctx, input }) => {
        const mfaRecoverySource = ctx.user.openId + ":" + (ctx.req.socket.remoteAddress ?? "unknown");
        let withinLimit: boolean;
        try {
          withinLimit = await consumeAdminMfaVerificationAttempt(mfaRecoverySource);
        } catch {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Ограничитель попыток MFA временно недоступен." });
        }
        if (!withinLimit) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много попыток. Повторите через 15 минут." });
        }
        const passwordValid = await verifyAdminCredentials(ctx.user.email ?? ENV.adminEmail, input.password);
        if (!passwordValid) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Повторная проверка владельца не пройдена." });
        }
        try {
          const codeValid = await adminMfaStore.verifyAndConsumeCode(input.code);
          if (!codeValid) {
            throw new TRPCError({ code: "UNAUTHORIZED", message: "Повторная проверка владельца не пройдена." });
          }
          const codes = await adminMfaStore.generateRecoveryCodes();
          await resetAdminMfaVerificationAttempts(mfaRecoverySource);
          return { codes };
        } catch (error) {
          if (error instanceof TRPCError) throw error;
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось обновить резервные коды MFA." });
        }
      }),
    confirmEnrollment: adminProcedure
      .input(z.object({ code: z.string().regex(/^\d{6}$/u) }))
      .mutation(async ({ ctx, input }) => {
        const mfaConfirmSource = ctx.user.openId + ":" + (ctx.req.socket.remoteAddress ?? "unknown");
        let withinLimit: boolean;
        try {
          withinLimit = await consumeAdminMfaVerificationAttempt(mfaConfirmSource);
        } catch {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Ограничитель попыток MFA временно недоступен." });
        }
        if (!withinLimit) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много попыток подтверждения MFA. Повторите через 15 минут." });
        }
        try {
          const codes = await adminMfaStore.confirmEnrollment(input.code);
          if (!codes) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Код неверен или настройка MFA уже изменилась." });
          await resetAdminMfaVerificationAttempts(mfaConfirmSource);
          return { success: true as const, codes };
        } catch (error) {
          if (error instanceof TRPCError) throw error;
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось подтвердить MFA. Повторите попытку." });
        }
      }),
  }),

  agentDecisions: router({
    list: adminProcedure.input(agentDecisionListSchema).query(async ({ ctx, input }) => {
      try {
        return await agentDecisionStore.list(ctx.user.openId, input);
      } catch (error) {
        console.error("[AI Decisions] List unavailable", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Журнал решений недоступен. Проверьте БД и миграцию 0012." });
      }
    }),
    propose: adminProcedure.input(agentDecisionProposalCreateSchema).mutation(async ({ ctx, input }) => {
      try {
        return await agentDecisionStore.create(ctx.user.openId, input);
      } catch (error) {
        console.error("[AI Decisions] Proposal write failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось сохранить решение агентов. Проверьте БД и миграцию 0012." });
      }
    }),
    decide: adminProcedure.input(agentDecisionOwnerActionSchema).mutation(async ({ ctx, input }) => {
      try {
        const result = await agentDecisionStore.decide(
          ctx.user.openId, input.proposalId, input.expectedDigest, input.action,
        );
        if (!result.success) {
          throw new TRPCError({ code: "CONFLICT", message: "Решение уже обработано, просрочено или изменилось. Запросите новый анализ." });
        }
        return result;
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error("[AI Decisions] Owner action failed", error instanceof Error ? error.name : "unknown");
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Не удалось зафиксировать одобрение. Проверьте БД и миграцию 0012." });
      }
    }),
  }),

  agentBrain: router({
    missions: router({
      list: adminProcedure
        .input(agentMissionListSchema)
        .query(async ({ ctx, input }) => {
          try {
            return await agentBrainStore.listMissions(ctx.user.openId, input);
          } catch (error) {
            console.error("[AI Brain] Mission history unavailable", error instanceof Error ? error.name : "unknown");
            throw new TRPCError({
              code: "SERVICE_UNAVAILABLE",
              message: "Журнал миссий недоступен. Проверьте подключение БД и применение миграции 0011.",
            });
          }
        }),
    }),
    memory: router({
      list: adminProcedure
        .input(agentMemoryListSchema)
        .query(async ({ ctx, input }) => {
          try {
            return await agentBrainStore.listMemory(ctx.user.openId, input);
          } catch (error) {
            console.error("[AI Brain] Memory list unavailable", error instanceof Error ? error.name : "unknown");
            throw new TRPCError({
              code: "SERVICE_UNAVAILABLE",
              message: "Память AI Brain недоступна. Проверьте БД и миграцию 0011.",
            });
          }
        }),
      create: adminProcedure
        .input(agentMemoryCreateSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            return await agentBrainStore.createMemory(ctx.user.openId, input);
          } catch (error) {
            console.error("[AI Brain] Memory write failed", error instanceof Error ? error.name : "unknown");
            throw new TRPCError({
              code: "SERVICE_UNAVAILABLE",
              message: "Не удалось сохранить память AI Brain. Проверьте БД и миграцию 0011.",
            });
          }
        }),
      archive: adminProcedure
        .input(agentMemoryArchiveSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            const archived = await agentBrainStore.archiveMemory(ctx.user.openId, input.memoryId);
            if (!archived) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Запись памяти не найдена или уже архивирована." });
            }
            return { success: true as const };
          } catch (error) {
            if (error instanceof TRPCError) throw error;
            console.error("[AI Brain] Memory archive failed", error instanceof Error ? error.name : "unknown");
            throw new TRPCError({
              code: "SERVICE_UNAVAILABLE",
              message: "Не удалось архивировать запись памяти AI Brain.",
            });
          }
        }),
      retrieveContext: adminProcedure
        .input(z.object({
          agentId: z.enum(["market", "strategy", "risk", "critic", "bull", "bear", "research", "strategy_author"]),
          query: z.string().trim().min(2).max(120),
          limit: z.number().int().min(1).max(20).default(8),
        }).strict())
        .query(async ({ ctx, input }) => {
          try {
            return await agentBrainStore.retrieveContext(
              ctx.user.openId,
              input.agentId,
              input.query,
              input.limit,
            );
          } catch (error) {
            console.error("[AI Brain] Memory retrieval failed", error instanceof Error ? error.name : "unknown");
            throw new TRPCError({
              code: "SERVICE_UNAVAILABLE",
              message: "Не удалось получить контекст из памяти AI Brain.",
            });
          }
        }),
    }),
  }),

  paper: router({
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
  }),

  strategyFactory: router({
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
  }),

  researchAgent: router({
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
  }),

  futuresIntelligence: router({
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
  }),

  backtesting: router({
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
  }),

  historicalData: router({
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
  }),

  marketData: router({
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
  }),


  marketIntelligence: router({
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
  }),

  traderAssistant: router({
    chat: protectedProcedure
      .input(traderAssistantInputSchema)
      .mutation(async ({ ctx, input }) => {
        try {
          assertLLMConfigured();
        } catch (error) {
          if (error instanceof LlmConfigurationError) {
            console.error("[Skill Trader AI] Missing project model configuration", error.missingSetting);
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Служебная конфигурация AI требует проверки владельцем проекта." });
          }
          throw error;
        }

        const limit = traderAssistantRateLimiter.consume(ctx.user.openId);
        if (!limit.allowed) {
          if (limit.scope === "capacity") {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Чат временно ограничил новые сессии. Подождите и отправьте вопрос вручную позже; немедленный повтор недоступен." });
          }
          if (limit.scope === "day") {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Дневной лимит Skill Trader AI достигнут. Отправьте вопрос вручную после сброса лимита в 00:00 UTC; немедленный повтор недоступен." });
          }
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Слишком много запросов подряд. Отправьте вопрос вручную через ${limit.retryAfterSeconds} сек.; автоматического или немедленного повтора нет.` });
        }

        try {
          return await askTraderAssistant(input);
        } catch (error) {
          if (error instanceof LlmConfigurationError) {
            console.error("[Skill Trader AI] Missing project model configuration", error.missingSetting);
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Служебная конфигурация AI требует проверки владельцем проекта." });
          }
          if (error instanceof TraderAssistantPipelineOutputError) {
            console.error("[Skill Trader AI] Invalid structured output", error.stage);
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Один из внутренних AI-этапов вернул неподходящий формат. Ответ не показан; автоматического повтора нет.",
            });
          }
          if (error instanceof LlmInvocationError) {
            const code = error.upstreamCode?.toLowerCase() ?? "";
            console.error("[Skill Trader AI] Upstream error", error.status, code || "unknown");

            if (error.status === 429 || /rate.?limit|too_many_requests/.test(code)) {
              throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Сервис AI ограничил частоту запросов. Подождите и отправьте вопрос вручную позже; автоматического повтора нет." });
            }
            if (/insufficient.*(credit|quota)|quota.*(exceed|insufficient)/.test(code)) {
              throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Недостаточно project credits для Skill Trader AI. Пополните проектный лимит и отправьте вопрос вручную; завершённые этапы могли расходовать credits. Автоматического повтора нет." });
            }
            if (error.status === 400 || error.status === 404 || error.status === 422 || /unsupported[_ -]?model|invalid[_ -]?model/.test(code)) {
              throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Модель отклонила запрос. Владелец проекта может проверить модель и параметры." });
            }
            if (error.status >= 400 && error.status < 500) {
              throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Служебная конфигурация AI требует проверки владельцем проекта." });
            }
            if (error.retryable) {
              throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Сервис Skill Trader AI временно недоступен. Кнопка запускает цепочку заново с первого этапа и может выполнить до трёх модельных вызовов." });
            }
            throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Сервис модели вернул постоянную ошибку; владелец проекта может проверить настройки AI." });
          }
          console.error("[Skill Trader AI] Model request failed", error instanceof Error ? error.name : "unknown error");
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Непредвиденная внутренняя ошибка Skill Trader AI. Автоматический повтор недоступен; внутренние подробности скрыты.",
          });
        }
      }),
  }),

  // TODO: add feature routers here, e.g.
  // todo: router({
  //   list: protectedProcedure.query(({ ctx }) =>
  //     db.getUserTodos(ctx.user.id)
  //   ),
  // }),
});

export type AppRouter = typeof appRouter;
