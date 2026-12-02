import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  agentMemoryArchiveSchema,
  agentMemoryCreateSchema,
  agentMemoryListSchema,
  agentMissionListSchema,
} from "@shared/agentMemory";
import {
  agentDecisionListSchema,
  agentDecisionOwnerActionSchema,
  agentDecisionProposalCreateSchema,
} from "@shared/agentDecisions";
import { agentBrainStore } from "../agent-control/AgentBrainStore";
import { agentDecisionStore } from "../agent-control/AgentDecisionStore";
import { adminProcedure, router } from "../_core/trpc";

export const agentDecisionsRouter = router({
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
});

export const agentBrainRouter = router({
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
});
