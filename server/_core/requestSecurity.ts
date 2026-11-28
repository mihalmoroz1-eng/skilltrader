import type { NextFunction, Request, Response } from "express";

type MutationOriginInput = {
  method: string;
  origin?: string;
  requestHost?: string;
  fetchSite?: string;
  production: boolean;
};

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SAFE_FETCH_SITES_WITHOUT_ORIGIN = new Set(["same-origin"]);

export function isSameOriginMutationAllowed(input: MutationOriginInput): boolean {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return true;

  const fetchSite = input.fetchSite?.toLowerCase();
  if (fetchSite === "cross-site" || fetchSite === "same-site") return false;

  if (!input.origin) {
    // Older/non-browser clients that omit both headers are not assumed safe for
    // cookie-authenticated mutations. The browser may omit Origin on a
    // same-origin request, but Fetch Metadata must then explicitly say so.
    return Boolean(fetchSite && SAFE_FETCH_SITES_WITHOUT_ORIGIN.has(fetchSite));
  }

  const requestHost = input.requestHost?.trim().toLowerCase();
  if (!requestHost) return false;

  try {
    const origin = new URL(input.origin);
    if (origin.username || origin.password || origin.host.toLowerCase() !== requestHost) {
      return false;
    }
    if (origin.protocol === "https:") return true;
    return !input.production &&
      origin.protocol === "http:" &&
      /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestHost);
  } catch {
    return false;
  }
}

export function sameOriginMutationGuard(req: Request, res: Response, next: NextFunction): void {
  const allowed = isSameOriginMutationAllowed({
    method: req.method,
    origin: req.get("origin"),
    requestHost: req.get("host"),
    fetchSite: req.get("sec-fetch-site"),
    production: process.env.NODE_ENV === "production",
  });

  if (!allowed) {
    res.status(403).json({ error: "Cross-origin mutation request rejected" });
    return;
  }

  next();
}
