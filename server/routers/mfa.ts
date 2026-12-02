import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { verifyAdminCredentials } from "../_core/adminAuth";
import { ENV } from "../_core/env";
import { AdminMfaAlreadyEnabledError, adminMfaStore } from "../adminMfaStore";
import {
  consumeAdminAccountLoginAttempt,
  consumeAdminMfaVerificationAttempt,
  resetAdminAccountLoginAttempts,
  resetAdminMfaVerificationAttempts,
} from "../adminLoginAttempts";
import { adminProcedure, router } from "../_core/trpc";

export const mfaRouter = router({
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
});
