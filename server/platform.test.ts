import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicPlatformConfig, publicPlatformScript } from "./_core/publicConfig";
import { getSessionCookieOptions } from "./_core/cookies";
import { SDKServer, sdk } from "./_core/sdk";
import type { AdminSessionRecord, AdminSessionStore } from "./adminSessions";
import { invokeLLM, listLLMModels, LlmInvocationError } from "./_core/llm";
import { generateImage } from "./_core/imageGeneration";
import { COOKIE_NAME } from "../shared/const";

beforeEach(() => { vi.stubEnv("LLM_PROVIDER", "manus"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("current platform integration", () => {
  it("exposes only named public runtime configuration", () => {
    const env = { MANUS_PROJECT_ID: "project-test", MANUS_API_KEY: "server-only-test", MANUS_JWT_SECRET: "signing-only-test", DATABASE_URL: "db-only-test", MANUS_API_BROWSER_KEY: "public-browser-test", MANUS_ANALYTICS_ENDPOINT: "https://analytics.example", MANUS_ANALYTICS_WEBSITE_ID: "site-test" };
    expect(publicPlatformConfig(env)).toMatchObject({ projectId: "project-test", apiBrowserKey: "public-browser-test" });
    const script = publicPlatformScript(env);
    for (const value of [env.MANUS_API_KEY, env.MANUS_JWT_SECRET, env.DATABASE_URL]) expect(script).not.toContain(value);
    const appended: unknown[] = [];
    const fakeDocument = { createElement: () => ({ setAttribute() {} }), head: { appendChild: (node: unknown) => appended.push(node) } };
    new Function("window", "document", script)({}, fakeDocument);
    expect(appended).toHaveLength(0);
    new Function("window", "document", publicPlatformScript({}))({}, fakeDocument);
    expect(appended).toHaveLength(0);
  });
  it("does not guess a production API when the project environment is absent", async () => {
    vi.stubEnv("MANUS_API_URL", ""); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    await expect(listLLMModels()).rejects.toThrow("MANUS_API_URL");
    expect(request).not.toHaveBeenCalled();
  });
  it.each([
    ["", "test-only", "MANUS_API_URL"],
    ["https://api.example", "", "MANUS_API_KEY"],
  ])("classifies missing LLM configuration as non-retryable (%s)", async (apiUrl, apiKey, missingSetting) => {
    vi.stubEnv("MANUS_API_URL", apiUrl);
    vi.stubEnv("MANUS_API_KEY", apiKey);
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    await expect(invokeLLM({ model: "gpt-6-luna", messages: [{ role: "user", content: "test" }] }))
      .rejects.toMatchObject({ name: "LlmConfigurationError", missingSetting });
    expect(request).not.toHaveBeenCalled();
  });
  it("requires a local Ollama model without requesting a paid provider", async () => {
    vi.stubEnv("LLM_PROVIDER", "ollama");
    vi.stubEnv("OLLAMA_MODEL", "");
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    await expect(invokeLLM({ messages: [{ role: "user", content: "test" }] }))
      .rejects.toMatchObject({ name: "LlmConfigurationError", missingSetting: "OLLAMA_MODEL" });
    expect(request).not.toHaveBeenCalled();
  });
  it("uses DeepSeek R1 8B for every local agent call even when a caller names another model", async () => {
    vi.stubEnv("LLM_PROVIDER", "ollama");
    vi.stubEnv("OLLAMA_API_URL", "http://127.0.0.1:11434/v1");
    vi.stubEnv("OLLAMA_MODEL", "deepseek-r1:8b");
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "deepseek-test", created: 1, model: "deepseek-r1:8b",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", request);
    await invokeLLM({
      model: "legacy-hosted-model",
      messages: [{ role: "user", content: "test" }],
      maxRetries: 0,
    });
    const payload = JSON.parse(request.mock.calls[0][1].body as string);
    expect(payload.model).toBe("deepseek-r1:8b");
    expect(request.mock.calls[0][1].headers).toEqual({ "content-type": "application/json" });
  });

  it("routes only the explicitly configured critic model to Qwen", async () => {
    vi.stubEnv("LLM_PROVIDER", "ollama");
    vi.stubEnv("OLLAMA_API_URL", "http://127.0.0.1:11434/v1");
    vi.stubEnv("OLLAMA_MODEL", "deepseek-r1:8b");
    vi.stubEnv("OLLAMA_CRITIC_MODEL", "qwen3:8b");
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "qwen-critic-test", created: 1, model: "qwen3:8b",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", request);
    await invokeLLM({
      model: "qwen3:8b",
      messages: [{ role: "user", content: "critic test" }],
      maxRetries: 0,
    });
    const payload = JSON.parse(request.mock.calls[0][1].body as string);
    expect(payload.model).toBe("qwen3:8b");
  });

  it("uses the local Ollama OpenAI-compatible endpoint without an API key", async () => {
    vi.stubEnv("LLM_PROVIDER", "ollama");
    vi.stubEnv("OLLAMA_API_URL", "http://127.0.0.1:11434/v1");
    vi.stubEnv("OLLAMA_MODEL", "qwen3:8b");
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "ollama-test", created: 1, model: "qwen3:8b",
      choices: [{ index: 0, message: { role: "assistant", content: "local response" }, finish_reason: "stop" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", request);
    await invokeLLM({
      messages: [{ role: "user", content: "test" }],
      maxCompletionTokens: 256,
      reasoning: { effort: "low" },
      maxRetries: 0,
    });
    expect(request.mock.calls[0][0]).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(request.mock.calls[0][1].headers).toEqual({ "content-type": "application/json" });
    const payload = JSON.parse(request.mock.calls[0][1].body as string);
    expect(payload).toMatchObject({ model: "qwen3:8b", max_tokens: 256 });
    expect(payload).not.toHaveProperty("tool_choice");
    expect(payload).not.toHaveProperty("max_completion_tokens");
    expect(payload).not.toHaveProperty("reasoning");
  });
  it("forwards GPT completion-token caps and reasoning in the documented payload", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "completion-test", created: 1, model: "gpt-6-luna",
      choices: [{ index: 0, message: { role: "assistant", content: "Учебный ответ" }, finish_reason: "stop" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", request);
    await invokeLLM({
      model: "gpt-6-luna",
      messages: [{ role: "user", content: "Объясни" }],
      maxCompletionTokens: 700,
      reasoning: { effort: "low" },
    });
    const payload = JSON.parse(request.mock.calls[0][1].body as string);
    expect(payload).toMatchObject({ model: "gpt-6-luna", max_completion_tokens: 700, reasoning: { effort: "low" } });
    expect(payload).not.toHaveProperty("max_tokens");
  });
  it("forwards strict JSON-schema response formats for pipeline analysis stages", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "json-schema-test", created: 1, model: "gpt-6-luna",
      choices: [{ index: 0, message: { role: "assistant", content: "{}" }, finish_reason: "stop" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", request);
    const responseFormat = {
      type: "json_schema" as const,
      json_schema: { name: "stage_result", strict: true, schema: { type: "object", properties: {}, required: [], additionalProperties: false } },
    };
    await invokeLLM({ model: "gpt-6-luna", messages: [{ role: "user", content: "Проверка" }], responseFormat, maxRetries: 0 });
    const payload = JSON.parse(request.mock.calls[0][1].body as string);
    expect(payload.response_format).toEqual(responseFormat);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("does not retry permanent upstream 4xx errors and does not expose their body", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: "unsupported_model", message: "private upstream detail" } }), {
      status: 400, statusText: "Bad Request", headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", request);
    const pending = invokeLLM({ model: "gpt-6-luna", messages: [{ role: "user", content: "test" }] });
    await expect(pending).rejects.toBeInstanceOf(LlmInvocationError);
    await expect(pending).rejects.toMatchObject({ status: 400, upstreamCode: "unsupported_model", retryable: false });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("retries transient upstream 5xx errors", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn()
      .mockResolvedValueOnce(new Response("temporary failure", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "transient-test", created: 1, model: "gpt-6-luna",
        choices: [{ index: 0, message: { role: "assistant", content: "Recovered" }, finish_reason: "stop" }],
      }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", request);
    await expect(invokeLLM({ model: "gpt-6-luna", messages: [{ role: "user", content: "test" }] })).resolves.toMatchObject({ model: "gpt-6-luna" });
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("honors a zero-retry cap to prevent hidden additional model calls", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn().mockResolvedValue(new Response("temporary failure", { status: 503 }));
    vi.stubGlobal("fetch", request);
    await expect(invokeLLM({
      model: "gpt-6-luna",
      messages: [{ role: "user", content: "test" }],
      maxRetries: 0,
    })).rejects.toMatchObject({ status: 503, retryable: true });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("classifies a rejected fetch as an explicitly retryable network failure", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", request);
    await expect(invokeLLM({
      model: "gpt-6-luna",
      messages: [{ role: "user", content: "test" }],
      maxRetries: 0,
    })).rejects.toMatchObject({
      name: "LlmInvocationError",
      status: 0,
      upstreamCode: "network_error",
      retryable: true,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("aborts a stalled upstream request at its deadline without retrying", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) {
        reject(new Error("Missing upstream timeout signal"));
        return;
      }
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", request);
    await expect(invokeLLM({
      model: "gpt-6-luna",
      messages: [{ role: "user", content: "test" }],
      timeoutMs: 10,
    })).rejects.toMatchObject({ name: "LlmInvocationError", status: 0, upstreamCode: "timeout", retryable: true });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("does not wait for stalled retry-body cleanup beyond the global deadline", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const response = new Response("temporary failure", { status: 503 });
    vi.spyOn(response.body!, "cancel").mockImplementation(() => new Promise<void>(() => {}));
    const request = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", request);
    await expect(invokeLLM({
      model: "gpt-6-luna",
      messages: [{ role: "user", content: "test" }],
      timeoutMs: 10,
    })).rejects.toMatchObject({ name: "LlmInvocationError", status: 0, upstreamCode: "timeout", retryable: true });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("persists URL-only image results through current managed storage", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ image: { url: "https://image.example/result.png", mimeType: "image/png" } })))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: "https://upload.example/object" })))
      .mockResolvedValueOnce(new Response(""));
    vi.stubGlobal("fetch", request);
    const image = await generateImage({ prompt: "test", originalImages: [] });
    expect(image.url).toMatch(/^\/manus-storage\/generated\//);
    expect(request).toHaveBeenCalledTimes(4);
    expect(JSON.parse(request.mock.calls[0][1].body)).toHaveProperty("originalImages");
  });
  it("uses a distinct secure app cookie behind the HTTPS Preview proxy", () => {
    expect(COOKIE_NAME).not.toBe("app_session_id");
    expect(getSessionCookieOptions({ protocol: "http", headers: {} } as never)).toMatchObject({ secure: true, httpOnly: true, sameSite: "none" });
  });
  it("binds signed app sessions to this project and accepts an empty display name", async () => {
    vi.stubEnv("MANUS_PROJECT_ID", "project-test");
    vi.stubEnv("MANUS_JWT_SECRET", "unit-test-signing-key-never-deployed");
    const token = await sdk.signSession({ openId: "user-test", appId: "project-test", name: "" });
    expect(await sdk.verifySession(token)).toMatchObject({ openId: "user-test" });
    vi.stubEnv("MANUS_PROJECT_ID", "different-project");
    expect(await sdk.verifySession(token)).toBeNull();
  });
  it("rejects a valid signed non-admin session", async () => {
    vi.stubEnv("MANUS_PROJECT_ID", "project-test");
    vi.stubEnv("MANUS_JWT_SECRET", "unit-test-signing-key-never-deployed");
    vi.stubEnv("SKILL_TRADER_ADMIN_EMAIL", "admin@example.com");
    const token = await sdk.signSession({ openId: "user-test", appId: "project-test", name: "Demo user" });
    await expect(sdk.authenticateRequest({
      headers: { cookie: `${COOKIE_NAME}=${token}` },
      path: "/api/trpc/traderAssistant.chat",
    } as never)).rejects.toThrow("Administrator session required");
  });

  it("authenticates the configured administrator with an isolated session store", async () => {
    vi.stubEnv("MANUS_PROJECT_ID", "project-test");
    vi.stubEnv("MANUS_JWT_SECRET", "unit-test-signing-key-never-deployed");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("SKILL_TRADER_ADMIN_EMAIL", "admin@example.com");
    const sessions = new Map<string, AdminSessionRecord>();
    const store: AdminSessionStore = {
      async create(session) { sessions.set(session.id, session); },
      async isActive(id, now) {
        const session = sessions.get(id);
        return Boolean(session && session.expiresAt > now);
      },
      async revoke() {},
    };
    const testSdk = new SDKServer(undefined, store);
    const token = await testSdk.createAdminSessionToken("admin@example.com");
    const user = await testSdk.authenticateRequest({
      headers: { cookie: `${COOKIE_NAME}=${token}` },
      path: "/api/trpc/traderAssistant.chat",
    } as never);
    expect(user).toMatchObject({
      name: "Administrator", email: "admin@example.com", role: "admin", id: -1,
    });
  });
});
