import type { RequestHandler } from "express";

export function createReadinessHandler(dependencies: {
  checkDatabase: () => Promise<boolean>;
}): RequestHandler {
  return async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const databaseReady = await dependencies.checkDatabase();
      if (!databaseReady) {
        res.status(503).json({ status: "not_ready" });
        return;
      }
      res.status(200).json({ status: "ready" });
    } catch {
      // Readiness is intentionally a bounded public signal. Do not expose
      // database errors, connection strings, hostnames or schema details.
      res.status(503).json({ status: "not_ready" });
    }
  };
}
