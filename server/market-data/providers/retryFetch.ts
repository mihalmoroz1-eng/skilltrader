export type ProviderRetryOptions = {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
};

const defaultSleep = (milliseconds: number) =>
  new Promise<void>(resolve => setTimeout(resolve, milliseconds));

function retryAfterMilliseconds(value: string | null, now: number): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

function isRetryableNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error instanceof TypeError ||
    error.name === "TimeoutError" ||
    error.name === "AbortError";
}

/**
 * Retry an idempotent provider request on transient network failures, timeouts,
 * HTTP 408 and 5xx. A 429 is retried only when the provider supplies a short
 * Retry-After value; HTTP 418 is never retried.
 */
export async function fetchWithRetry(
  request: () => Promise<Response>,
  options: ProviderRetryOptions = {},
): Promise<Response> {
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 250;
  const maxDelayMs = options.maxDelayMs ?? 2_000;
  const sleep = options.sleep ?? defaultSleep;

  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0 || maxRetries > 5 ||
      !Number.isSafeInteger(baseDelayMs) || baseDelayMs < 0 ||
      !Number.isSafeInteger(maxDelayMs) || maxDelayMs < 0) {
    throw new Error("Invalid provider retry configuration");
  }

  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await request();
    } catch (error) {
      if (!isRetryableNetworkError(error) || attempt >= maxRetries) throw error;
      await sleep(Math.min(maxDelayMs, baseDelayMs * 2 ** attempt));
      continue;
    }

    const retryableStatus =
      response.status === 408 ||
      (response.status >= 500 && response.status <= 599) ||
      response.status === 429;
    if (!retryableStatus || attempt >= maxRetries) return response;

    const retryAfter = retryAfterMilliseconds(response.headers.get("retry-after"), Date.now());
    if (response.status === 429 && retryAfter === undefined) return response;
    if (retryAfter !== undefined && retryAfter > maxDelayMs) return response;

    try {
      await response.body?.cancel();
    } catch {
      // Preserve the retry decision when the upstream body is already closing.
    }

    const delay = retryAfter ?? Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
    await sleep(delay);
  }
}
