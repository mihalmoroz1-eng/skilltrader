// Platform values are read at use time. See the Webdev service/authentication skills.
export const ENV = {
  get appId() { return process.env.MANUS_PROJECT_ID ?? "skilltrader"; },
  // Generic platform callbacks may still carry legacy MANUS JWT tickets.
  // Admin sessions always use the dedicated key below in production.
  get cookieSecret() { return process.env.AUTH_SESSION_SECRET ?? process.env.MANUS_JWT_SECRET ?? ""; },
  get adminSessionSecret() {
    return process.env.AUTH_SESSION_SECRET ??
      (process.env.NODE_ENV === "production" ? "" : process.env.MANUS_JWT_SECRET ?? "");
  },
  get legacySessionSecret() { return process.env.MANUS_JWT_SECRET ?? ""; },
  get adminEmail() { return process.env.SKILL_TRADER_ADMIN_EMAIL ?? ""; },
  get adminPasswordHash() { return process.env.SKILL_TRADER_ADMIN_PASSWORD_HASH ?? ""; },
  get adminMfaEncryptionKey() { return process.env.ADMIN_MFA_ENCRYPTION_KEY ?? ""; },
  get databaseUrl() { return process.env.DATABASE_URL ?? ""; },
  get oAuthServerUrl() { return process.env.MANUS_OAUTH_API_URL ?? ""; },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() { return process.env.OWNER_OPEN_ID ?? ""; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  get forgeApiUrl() { return process.env.MANUS_API_URL ?? ""; },
  get forgeApiKey() { return process.env.MANUS_API_KEY ?? ""; },
  get llmProvider() { return process.env.LLM_PROVIDER === "manus" ? "manus" : "ollama"; },
  get ollamaApiUrl() { return process.env.OLLAMA_API_URL ?? "http://127.0.0.1:11434/v1"; },
  get ollamaModel() { return process.env.OLLAMA_MODEL === undefined ? "deepseek-r1:8b" : process.env.OLLAMA_MODEL.trim(); },
  get ollamaCriticModel() { return process.env.OLLAMA_CRITIC_MODEL === undefined ? "qwen3:8b" : process.env.OLLAMA_CRITIC_MODEL.trim(); },
};
