export interface MarketStreamSseResponse {
  writableLength: number;
  write(chunk: string): boolean;
  end(): void;
  once(event: "close" | "finish", listener: () => void): unknown;
}

/**
 * Owns one SSE response lifecycle. All termination paths share an idempotent
 * close operation so subscriber and per-user capacity are released once.
 */
export class MarketStreamSseSession {
  private closed = false;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly response: MarketStreamSseResponse,
    private readonly releaseClient: () => void,
    private readonly onClose: () => void = () => undefined,
    private readonly maxBufferedBytes = 256 * 1024,
  ) {
    if (!Number.isSafeInteger(maxBufferedBytes) || maxBufferedBytes < 1) {
      throw new Error("maxBufferedBytes must be a positive integer");
    }

    response.once("close", () => this.close());
    response.once("finish", () => this.close());
  }

  get isClosed(): boolean {
    return this.closed;
  }

  setUnsubscribe(unsubscribe: () => void): void {
    if (this.closed) {
      unsubscribe();
      return;
    }
    this.unsubscribe = unsubscribe;
  }

  send(chunk: string): boolean {
    if (this.closed) return false;

    if (this.response.writableLength > this.maxBufferedBytes) {
      this.close();
      this.response.end();
      return false;
    }

    this.response.write(chunk);
    return true;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;

    try {
      this.unsubscribe?.();
    } finally {
      this.unsubscribe = null;
      try {
        this.onClose();
      } finally {
        this.releaseClient();
      }
    }
  }
}
