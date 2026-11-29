import { describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { COOKIE_NAME } from "@shared/const";
import { appRouter } from "./routers";

function anonymousCaller() {
  const clearCookie = vi.fn();
  const context = {
    req: { ip: "127.0.0.1", path: "/api/trpc" },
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

  it("logout clears the exact session cookie using the login cookie policy", async () => {
    const { caller, clearCookie } = anonymousCaller();
    await expect(caller.auth.logout()).resolves.toEqual({ success: true });
    expect(clearCookie).toHaveBeenCalledTimes(1);
    expect(clearCookie).toHaveBeenCalledWith(COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/",
      maxAge: -1,
    });
  });
});
