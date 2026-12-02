import type { Express } from "express";
import fs from "fs";
import { type Server } from "http";
import { nanoid } from "nanoid";
import path from "path";
import { createServer as createViteServer } from "vite";
import viteConfig from "../../vite.config";

export function getAllowedViteHosts(): string[] {
  const configuredHosts = process.env.VITE_ALLOWED_HOSTS?.trim() || "localhost,127.0.0.1";
  const hosts = configuredHosts.split(",").map(host => host.trim()).filter(Boolean);
  // Control characters and path separators are exactly what this validation must reject.
  // eslint-disable-next-line no-control-regex
  if (hosts.length === 0 || hosts.some(host => host === "*" || /[\u0000-\u0020/]/u.test(host))) {
    throw new Error("VITE_ALLOWED_HOSTS must contain explicit hostnames; wildcards are not allowed");
  }
  return [...new Set(hosts)];
}

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: getAllowedViteHosts(),
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    // Keep the file-serving limits of vite.config.ts; only the options above differ here.
    server: { ...viteConfig.server, ...serverOptions },
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}
