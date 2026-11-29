import { afterEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { COOKIE_NAME } from "@shared/const";
import { appRouter } from "./routers";
import { sdk } from "./_core/sdk";

afterEach(() => { vi.restoreAllMocks(); });

function anonymousCaller() {
  const clearCookie = vi.fn();
  const context = {
    req: { ip: "127.0.0.1", path: "/api/trpc", headers: { cookie: "" } },
    res: { clearCookie },
    user: null,
  } as unknown as Parameters<typeof appRouter.createCaller>[0];

  return { caller: appRouter.createCaller(context), clearCookie };
}

describe("private single-owner tRPC access boundary", () => {
  it("allows the public session probe to return null without exposing an identity", async () => {
    const { caller } = anonymousCaller();
    await expect(caller.auth.me()).resolves.toBeNull();
  });

  it("rejects anonymous PAPER portfolio reads before reaching the store", async () => {
    const { caller } = anonymousCaller();
    await expect(caller.paper.portfolio()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("rejects anonymous PAPER synchronization before running an operation", async () => {
    const { caller } = anonymousCaller();
    await expect(caller.paper.sync()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("rejects anonymous calls across every protected feature router", async () => {
    const { caller } = anonymousCaller();
    const protectedCalls: Array<[string, () => Promise<unknown>]> = [
      ["researchAgent.analyze", () => caller.researchAgent.analyze(undefined as never)],
      ["futuresIntelligence.analyze", () => caller.futuresIntelligence.analyze(undefined as never)],
      ["backtesting.run", () => caller.backtesting.run(undefined as never)],
      ["historicalData.candles", () => caller.historicalData.candles(undefined as never)],
      ["marketData.candles", () => caller.marketData.candles(undefined as never)],
      ["marketIntelligence.analyze", () => caller.marketIntelligence.analyze(undefined as never)],
      ["strategyFactory.propose", () => caller.strategyFactory.propose(undefined as never)],
      ["strategyFactory.evaluate", () => caller.strategyFactory.evaluate(undefined as never)],
      ["traderAssistant.chat", () => caller.traderAssistant.chat(undefined as never)],
    ];

    for (const [route, call] of protectedCalls) {
      await expect(call(), route).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    }
  });

  it("after logout, a browser request without the cleared cookie is unauthenticated", async () => {
    const { caller, clearCookie } = anonymousCaller();
    await caller.auth.logout();
    expect(clearCookie).toHaveBeenCalledTimes(1);

    const request = {
      path: "/api/trpc",
      headers: { cookie: "" },
    } as Parameters<typeof sdk.authenticateRequest>[0];
    await expect(sdk.authenticateRequest(request))
      .rejects.toThrow("Invalid session cookie");
  });

  it("logout revokes the server session and clears the exact cookie policy", async () => {
    const { caller, clearCookie } = anonymousCaller();
    const revoke = vi.spyOn(sdk, "revokeAdminSessionFromRequest").mockResolvedValue(true);
    await expect(caller.auth.logout()).resolves.toEqual({ success: true });
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(clearCookie).toHaveBeenCalledTimes(1);
    expect(clearCookie).toHaveBeenCalledWith(COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/",
      maxAge: -1,
    });
  });

  it("clears the browser cookie but reports failure when server revocation is unavailable", async () => {
    const { caller, clearCookie } = anonymousCaller();
    vi.spyOn(sdk, "revokeAdminSessionFromRequest").mockRejectedValue(new Error("database unavailable"));
    await expect(caller.auth.logout()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(clearCookie).toHaveBeenCalledWith(COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/",
      maxAge: -1,
    });
  });
});
