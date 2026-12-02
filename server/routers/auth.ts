import { ADMIN_SESSION_TTL_MS, COOKIE_NAME } from "@shared/const";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { verifyAdminCredentials } from "../_core/adminAuth";
import { ENV } from "../_core/env";
import { getSessionCookieOptions } from "../_core/cookies";
import { sdk } from "../_core/sdk";
import { publicProcedure, router } from "../_core/trpc";
import { adminMfaStore } from "../adminMfaStore";
import {
  consumeAdminAccountLoginAttempt,
  consumeAdminMfaVerificationAttempt,
  resetAdminAccountLoginAttempts,
  resetAdminMfaVerificationAttempts,
} from "../adminLoginAttempts";

export const authRouter = router({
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
});
