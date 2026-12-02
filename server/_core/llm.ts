import { ENV } from "./env";
import { resolveLocalModelRole } from "./modelRuntimePolicy";

export type Role = "system" | "user" | "assistant" | "tool" | "function";

export type TextContent = {
  type: "text";
  text: string;
};

export type ImageContent = {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
};

export type FileContent = {
  type: "file_url";
  file_url: {
    url: string;
    mime_type?: "audio/mpeg" | "audio/wav" | "application/pdf" | "audio/mp4" | "video/mp4" ;
  };
};

export type MessageContent = string | TextContent | ImageContent | FileContent;

export type Message = {
  role: Role;
  content: MessageContent | MessageContent[];
  name?: string;
  tool_call_id?: string;
};

export type Tool = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

export type ToolChoicePrimitive = "none" | "auto" | "required";
export type ToolChoiceByName = { name: string };
export type ToolChoiceExplicit = {
  type: "function";
  function: {
    name: string;
  };
};

export type ToolChoice =
  | ToolChoicePrimitive
  | ToolChoiceByName
  | ToolChoiceExplicit;

export type InvokeParams = {
  messages: Message[];
  tools?: Tool[];
  toolChoice?: ToolChoice;
  tool_choice?: ToolChoice;
  maxTokens?: number;
  max_tokens?: number;
  maxCompletionTokens?: number;
  max_completion_tokens?: number;
  /** Overall upstream request deadline in milliseconds; defaults to 45 seconds. */
  timeoutMs?: number;
  /** Maximum transient upstream retries; defaults to the shared retry policy. */
  maxRetries?: number;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  model?: string;
  thinking?: Record<string, unknown>;
  reasoning?: Record<string, unknown>;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type InvokeResult = {
  id: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: Role;
      content: string | Array<TextContent | ImageContent | FileContent>;
      tool_calls?: ToolCall[];
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
};

export type JsonSchema = {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

export type OutputSchema = JsonSchema;

export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: JsonSchema };

const ensureArray = (
  value: MessageContent | MessageContent[]
): MessageContent[] => (Array.isArray(value) ? value : [value]);

const normalizeContentPart = (
  part: MessageContent
): TextContent | ImageContent | FileContent => {
  if (typeof part === "string") {
    return { type: "text", text: part };
  }

  if (part.type === "text") {
    return part;
  }

  if (part.type === "image_url") {
    return part;
  }

  if (part.type === "file_url") {
    return part;
  }

  throw new Error("Unsupported message content part");
};

const normalizeMessage = (message: Message) => {
  const { role, name, tool_call_id } = message;

  if (role === "tool" || role === "function") {
    const content = ensureArray(message.content)
      .map(part => (typeof part === "string" ? part : JSON.stringify(part)))
      .join("\n");

    return {
      role,
      name,
      tool_call_id,
      content,
    };
  }

  const contentParts = ensureArray(message.content).map(normalizeContentPart);

  // If there's only text content, collapse to a single string for compatibility
  if (contentParts.length === 1 && contentParts[0].type === "text") {
    return {
      role,
      name,
      content: contentParts[0].text,
    };
  }

  return {
    role,
    name,
    content: contentParts,
  };
};

const normalizeToolChoice = (
  toolChoice: ToolChoice | undefined,
  tools: Tool[] | undefined
): "none" | "auto" | ToolChoiceExplicit | undefined => {
  if (!toolChoice) return undefined;

  if (toolChoice === "none" || toolChoice === "auto") {
    return toolChoice;
  }

  if (toolChoice === "required") {
    if (!tools || tools.length === 0) {
      throw new Error(
        "tool_choice 'required' was provided but no tools were configured"
      );
    }

    if (tools.length > 1) {
      throw new Error(
        "tool_choice 'required' needs a single tool or specify the tool name explicitly"
      );
    }

    return {
      type: "function",
      function: { name: tools[0].function.name },
    };
  }

  if ("name" in toolChoice) {
    return {
      type: "function",
      function: { name: toolChoice.name },
    };
  }

  return toolChoice;
};

export class LlmConfigurationError extends Error {
  constructor(readonly missingSetting: "MANUS_API_URL" | "MANUS_API_KEY" | "OLLAMA_MODEL") {
    super(`${missingSetting} is not configured`);
    this.name = "LlmConfigurationError";
  }
}

const platformApiBase = () => {
  if (!ENV.forgeApiUrl.trim()) throw new LlmConfigurationError("MANUS_API_URL");
  return ENV.forgeApiUrl.replace(/\/$/, "");
};
const resolveApiUrl = () => ENV.llmProvider === "ollama"
  ? `${ENV.ollamaApiUrl.replace(/\/+$/, "")}/chat/completions`
  : `${platformApiBase()}/v1/chat/completions`;

const assertApiKey = () => {
  if (!ENV.forgeApiKey) {
    throw new LlmConfigurationError("MANUS_API_KEY");
  }
};

export function assertLLMConfigured() {
  assertChatLLMConfigured();
}

function assertChatLLMConfigured(): void {
  if (ENV.llmProvider === "ollama") {
    if (!ENV.ollamaModel.trim()) throw new LlmConfigurationError("OLLAMA_MODEL");
    if (!ENV.ollamaCriticModel.trim()) throw new LlmConfigurationError("OLLAMA_MODEL");
    return;
  }
  platformApiBase();
  assertApiKey();
}

const normalizeResponseFormat = ({
  responseFormat,
  response_format,
  outputSchema,
  output_schema,
}: {
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
}):
  | { type: "json_schema"; json_schema: JsonSchema }
  | { type: "text" }
  | { type: "json_object" }
  | undefined => {
  const explicitFormat = responseFormat || response_format;
  if (explicitFormat) {
    if (
      explicitFormat.type === "json_schema" &&
      !explicitFormat.json_schema?.schema
    ) {
      throw new Error(
        "responseFormat json_schema requires a defined schema object"
      );
    }
    return explicitFormat;
  }

  const schema = outputSchema || output_schema;
  if (!schema) return undefined;

  if (!schema.name || !schema.schema) {
    throw new Error("outputSchema requires both name and schema");
  }

  return {
    type: "json_schema",
    json_schema: {
      name: schema.name,
      schema: schema.schema,
      ...(typeof schema.strict === "boolean" ? { strict: schema.strict } : {}),
    },
  };
};

const RETRY_MAX_RETRIES = 4;
const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 30_000;
const LLM_REQUEST_TIMEOUT_MS = 45_000;
const isRetryableHttpStatus = (status: number) =>
  status === 408 || status === 409 || status === 429 || status >= 500;

type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const finish = () => {
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(signal?.reason ?? new DOMException("Request aborted", "AbortError"));
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });

const parseRetryAfter = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
};

export class LlmInvocationError extends Error {
  constructor(
    readonly status: number,
    readonly upstreamCode: string | undefined,
    readonly retryable: boolean,
  ) {
    super(`LLM upstream returned status ${status}`);
    this.name = "LlmInvocationError";
  }
}

function readUpstreamErrorDetails(value: unknown): {
  hasError: boolean;
  code?: string;
  retryable?: boolean;
} {
  let body = value;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return { hasError: false };
    }
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { hasError: false };
  }

  const envelope = body as Record<string, unknown>;
  const error = typeof envelope.error === "object" && envelope.error !== null && !Array.isArray(envelope.error)
    ? envelope.error as Record<string, unknown>
    : undefined;
  const rawCode = error?.code ?? error?.type ?? envelope.code;
  const rawRetryable = envelope.retry_able ?? error?.retry_able;
  return {
    hasError: envelope.error !== undefined && envelope.error !== null,
    code: typeof rawCode === "string" && rawCode.length <= 120 ? rawCode : undefined,
    retryable: typeof rawRetryable === "boolean" ? rawRetryable : undefined,
  };
}

// Equal-jitter exponential backoff. The cap/2 floor guarantees a minimum
// delay so a misbehaving caller loop slows down instead of hammering the
// upstream while it keeps returning errors.
const computeBackoffDelay = (
  attempt: number,
  retryAfterMs?: number
): number => {
  const cap = Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS);
  const jittered = cap / 2 + Math.random() * (cap / 2);
  return Math.min(Math.max(jittered, retryAfterMs ?? 0), RETRY_MAX_DELAY_MS);
};

// Retries only transient HTTP statuses and network errors; permanent 4xx
// responses return immediately so callers can report the actual failure class.
const fetchWithBackoff = async (
  url: string,
  init: FetchInit,
  timeoutMs = LLM_REQUEST_TIMEOUT_MS,
  maxRetries = RETRY_MAX_RETRIES,
): Promise<Response> => {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (timeoutSignal.aborted) throw timeoutSignal.reason;
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: timeoutSignal });
    } catch (error) {
      if (timeoutSignal.aborted) throw new LlmInvocationError(0, "timeout", true);
      lastError = error;
      if (attempt === maxRetries) throw new LlmInvocationError(0, "network_error", true);
      console.warn(
        `LLM request retry ${attempt + 1}/${maxRetries} after network error`
      );
      await sleep(computeBackoffDelay(attempt), timeoutSignal);
      continue;
    }

    if (response.ok || !isRetryableHttpStatus(response.status) || attempt === maxRetries) {
      return response;
    }

    const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
    try {
      const cancellation = response.body?.cancel();
      if (cancellation) void cancellation.catch(() => {});
    } catch {
      // Body already settled; nothing to clean up.
    }
    console.warn(
      `LLM request retry ${attempt + 1}/${maxRetries} after status ${response.status}`
    );
    await sleep(computeBackoffDelay(attempt, retryAfterMs), timeoutSignal);
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("LLM request failed after exhausting retries");
};

export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  assertChatLLMConfigured();

  const {
    messages,
    tools,
    toolChoice,
    tool_choice,
    outputSchema,
    output_schema,
    responseFormat,
    response_format,
    model,
    thinking,
    reasoning,
    maxTokens,
    max_tokens,
    maxCompletionTokens,
    max_completion_tokens,
    timeoutMs,
    maxRetries,
  } = params;

  const resolvedMaxRetries = maxRetries ?? RETRY_MAX_RETRIES;
  if (!Number.isInteger(resolvedMaxRetries) || resolvedMaxRetries < 0 || resolvedMaxRetries > RETRY_MAX_RETRIES) {
    throw new RangeError(`maxRetries must be an integer between 0 and ${RETRY_MAX_RETRIES}`);
  }

  const payload: Record<string, unknown> = {
    messages: messages.map(normalizeMessage),
  };

  const resolvedModel = ENV.llmProvider === "ollama"
    ? resolveLocalModelRole(model, ENV.ollamaModel, ENV.ollamaCriticModel).model
    : model;
  if (resolvedModel) {
    payload.model = resolvedModel;
  }

  if (tools && tools.length > 0) {
    payload.tools = tools;
  }

  const normalizedToolChoice = normalizeToolChoice(
    toolChoice || tool_choice,
    tools
  );
  // Ollama OpenAI-compatible chat completions do not support tool_choice.
  // SkillTrade agents intentionally have no tools, so omit this field locally.
  if (normalizedToolChoice && ENV.llmProvider !== "ollama") {
    payload.tool_choice = normalizedToolChoice;
  }

  const resolvedMaxTokens = max_tokens ?? maxTokens;
  const resolvedMaxCompletionTokens = max_completion_tokens ?? maxCompletionTokens;
  if (ENV.llmProvider === "ollama") {
    const tokenLimit = resolvedMaxTokens ?? resolvedMaxCompletionTokens;
    if (typeof tokenLimit === "number") payload.max_tokens = tokenLimit;
  } else {
    if (typeof resolvedMaxTokens === "number") payload.max_tokens = resolvedMaxTokens;
    if (typeof resolvedMaxCompletionTokens === "number") payload.max_completion_tokens = resolvedMaxCompletionTokens;
    if (thinking) payload.thinking = thinking;
    if (reasoning) payload.reasoning = reasoning;
  }

  const normalizedResponseFormat = normalizeResponseFormat({
    responseFormat,
    response_format,
    outputSchema,
    output_schema,
  });

  if (normalizedResponseFormat) {
    payload.response_format = normalizedResponseFormat;
  }

  let response: Response;
  try {
    response = await fetchWithBackoff(resolveApiUrl(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(ENV.llmProvider === "ollama" ? {} : { authorization: `Bearer ${ENV.forgeApiKey}` }),
      },
      body: JSON.stringify(payload),
    }, timeoutMs, resolvedMaxRetries);
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new LlmInvocationError(0, "timeout", true);
    }
    throw error;
  }

  if (!response.ok) {
    const errorText = await response.text();
    const details = readUpstreamErrorDetails(errorText);
    throw new LlmInvocationError(
      response.status,
      details.code,
      details.retryable ?? isRetryableHttpStatus(response.status),
    );
  }

  const result: unknown = await response.json();
  const details = readUpstreamErrorDetails(result);
  if (details.hasError) {
    throw new LlmInvocationError(response.status, details.code, details.retryable ?? false);
  }
  return result as InvokeResult;
}

export type ModelInfo = {
  id: string;
  object: string;
  created: number;
  owned_by: string;
};

export type ModelsResponse = {
  object: string;
  data: ModelInfo[];
};

export async function listLLMModels(): Promise<ModelsResponse> {
  assertChatLLMConfigured();

  const url = ENV.llmProvider === "ollama"
    ? `${ENV.ollamaApiUrl.replace(/\/+$/, "")}/models`
    : `${platformApiBase()}/v1/models`;

  const response = await fetchWithBackoff(url, {
    headers: ENV.llmProvider === "ollama" ? {} : { authorization: `Bearer ${ENV.forgeApiKey}` },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `List LLM models failed: ${response.status} ${response.statusText} – ${errorText}`
    );
  }

  return (await response.json()) as ModelsResponse;
}
