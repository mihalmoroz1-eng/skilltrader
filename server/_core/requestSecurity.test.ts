import { describe, expect, it, vi } from "vitest";
import { isSameOriginMutationAllowed, sameOriginMutationGuard } from "./requestSecurity";

describe("same-origin mutation protection", () => {
  it("allows same-origin HTTPS mutations", () => {
    expect(isSameOriginMutationAllowed({
      method: "POST",
      origin: "https://skilltrader.example",
      requestHost: "skilltrader.example",
      fetchSite: "same-origin",
      production: true,
    })).toBe(true);
  });

  it("rejects cross-origin and sibling-subdomain mutations", () => {
    for (const origin of ["https://attacker.example", "https://other.skilltrader.example"]) {
      expect(isSameOriginMutationAllowed({
        method: "POST",
        origin,
        requestHost: "skilltrader.example",
        fetchSite: "same-site",
        production: true,
      })).toBe(false);
    }
  });

  it("rejects missing origins explicitly marked cross-site", () => {
    expect(isSameOriginMutationAllowed({
      method: "POST",
      requestHost: "skilltrader.example",
      fetchSite: "cross-site",
      production: true,
    })).toBe(false);
  });

  it("rejects HTTP origins in production and permits localhost in development", () => {
    expect(isSameOriginMutationAllowed({
      method: "POST",
      origin: "http://skilltrader.example",
      requestHost: "skilltrader.example",
      production: true,
    })).toBe(false);

    expect(isSameOriginMutationAllowed({
      method: "POST",
      origin: "http://localhost:3000",
      requestHost: "localhost:3000",
      production: false,
    })).toBe(true);
  });

  it("keeps safe read-only methods available without an Origin header", () => {
    expect(isSameOriginMutationAllowed({
      method: "GET",
      requestHost: "skilltrader.example",
      fetchSite: "cross-site",
      production: true,
    })).toBe(true);
  });

  it("rejects mutations when both Origin and Fetch Metadata are missing", () => {
    expect(isSameOriginMutationAllowed({
      method: "POST",
      requestHost: "skilltrader.example",
      production: true,
    })).toBe(false);
  });

  it("allows a same-origin browser mutation when Fetch Metadata is present but Origin is omitted", () => {
    expect(isSameOriginMutationAllowed({
      method: "POST",
      requestHost: "skilltrader.example",
      fetchSite: "same-origin",
      production: true,
    })).toBe(true);
  });


  it("calls next for an allowed same-origin mutation", () => {
    const next = vi.fn();
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const headers: Record<string, string> = {
      origin: "https://skilltrader.example",
      host: "skilltrader.example",
      "sec-fetch-site": "same-origin",
    };
    const request = {
      method: "POST",
      get: (name: string) => headers[name.toLowerCase()],
    };

    sameOriginMutationGuard(request as never, response as never, next);

    expect(next).toHaveBeenCalledOnce();
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
  });

  it("returns 403 and stops an untrusted cross-origin mutation", () => {
    const next = vi.fn();
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const headers: Record<string, string> = {
      origin: "https://attacker.example",
      host: "skilltrader.example",
      "sec-fetch-site": "cross-site",
    };
    const request = {
      method: "POST",
      get: (name: string) => headers[name.toLowerCase()],
    };

    sameOriginMutationGuard(request as never, response as never, next);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(response.json).toHaveBeenCalledWith({
      error: "Cross-origin mutation request rejected",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects malformed or hostless origins", () => {
    expect(isSameOriginMutationAllowed({
      method: "POST",
      origin: "not-an-origin",
      requestHost: "skilltrader.example",
      production: true,
    })).toBe(false);
  });
});
