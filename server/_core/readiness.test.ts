import { createServer, type Server } from "node:http";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createReadinessHandler } from "./readiness";

describe("API readiness endpoint", () => {
  const servers: Server[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) => {
      server.closeAllConnections();
      server.close(error => error ? reject(error) : resolve());
    })));
  });

  async function start(checkDatabase: () => Promise<boolean>) {
    const app = express();
    app.get("/api/ready", createReadinessHandler({ checkDatabase }));
    const server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port");
    return fetch(`http://127.0.0.1:${address.port}/api/ready`);
  }

  it("returns ready only when the database check succeeds", async () => {
    const checkDatabase = vi.fn(async () => true);
    const response = await start(checkDatabase);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ready" });
    expect(checkDatabase).toHaveBeenCalledOnce();
  });

  it("returns 503 when the database is unavailable", async () => {
    const response = await start(async () => false);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "not_ready" });
  });

  it("does not leak database errors in the public response", async () => {
    const response = await start(async () => { throw new Error("mysql://private-host/secret"); });
    expect(response.status).toBe(503);
    expect(await response.text()).toBe(JSON.stringify({ status: "not_ready" }));
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
