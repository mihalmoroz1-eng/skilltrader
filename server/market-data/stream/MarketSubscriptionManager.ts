import type {
  MarketStreamEvent,
  MarketStreamKey,
  MarketStreamListener,
  MarketStreamPayload,
  MarketStreamProvider,
} from "./MarketStreamTypes";
import {
  isValidStreamTimestamp,
  marketStreamKeyId,
  normalizeMarketStreamKey,
} from "./MarketStreamTypes";

type SubscriptionEntry = {
  key: MarketStreamKey;
  generation: number;
  listeners: Set<MarketStreamListener>;
  ready: Promise<void>;
  dispose: (() => void) | null;
  closing: boolean;
};

export type MarketSubscriptionManagerOptions = {
  maxActiveKeys?: number;
  maxSubscribersPerKey?: number;
  now?: () => number;
};

export class MarketSubscriptionLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketSubscriptionLimitError";
  }
}

export class MarketSubscriptionManager {
  private readonly entries = new Map<string, SubscriptionEntry>();
  private nextGeneration = 1;
  private readonly maxActiveKeys: number;
  private readonly maxSubscribersPerKey: number;
  private readonly now: () => number;

  constructor(
    private readonly provider: MarketStreamProvider,
    options: MarketSubscriptionManagerOptions = {},
  ) {
    this.maxActiveKeys = options.maxActiveKeys ?? 20;
    this.maxSubscribersPerKey = options.maxSubscribersPerKey ?? 100;
    this.now = options.now ?? Date.now;

    if (!provider || typeof provider.exchange !== "string") {
      throw new Error("A market stream provider is required");
    }
    if (!Number.isSafeInteger(this.maxActiveKeys) || this.maxActiveKeys < 1) {
      throw new Error("maxActiveKeys must be a positive integer");
    }
    if (!Number.isSafeInteger(this.maxSubscribersPerKey) || this.maxSubscribersPerKey < 1) {
      throw new Error("maxSubscribersPerKey must be a positive integer");
    }
  }

  get activeKeyCount(): number {
    return this.entries.size;
  }

  getSubscriberCount(key: MarketStreamKey): number {
    const normalized = normalizeMarketStreamKey(key);
    return this.entries.get(marketStreamKeyId(normalized))?.listeners.size ?? 0;
  }

  async subscribe(keyInput: MarketStreamKey, listener: MarketStreamListener): Promise<() => void> {
    if (typeof listener !== "function") throw new Error("A stream listener is required");
    const key = normalizeMarketStreamKey(keyInput);
    if (key.exchange !== this.provider.exchange) {
      throw new Error("Market stream key does not match provider exchange");
    }

    const id = marketStreamKeyId(key);
    const entry = this.entries.get(id);

    if (entry) {
      if (entry.closing) throw new Error("Market stream subscription is closing");
      if (entry.listeners.size >= this.maxSubscribersPerKey) {
        throw new MarketSubscriptionLimitError("Subscriber limit reached for this market stream");
      }
      entry.listeners.add(listener);
      try {
        await entry.ready;
      } catch (error) {
        entry.listeners.delete(listener);
        throw error;
      }
      return this.createUnsubscribe(id, entry, listener);
    }

    if (this.entries.size >= this.maxActiveKeys) {
      throw new MarketSubscriptionLimitError("Active market stream limit reached");
    }

    const generation = this.nextGeneration++;
    const created: SubscriptionEntry = {
      key,
      generation,
      listeners: new Set([listener]),
      ready: Promise.resolve(),
      dispose: null,
      closing: false,
    };

    this.entries.set(id, created);
    created.ready = this.startProvider(id, created);

    try {
      await created.ready;
    } catch (error) {
      created.listeners.delete(listener);
      throw error;
    }

    return this.createUnsubscribe(id, created, listener);
  }

  async closeAll(): Promise<void> {
    const entries = [...this.entries.entries()];
    for (const [id, entry] of entries) {
      entry.closing = true;
      this.entries.delete(id);
      try {
        await entry.ready;
      } catch {
        // A failed connection has no live resource to close.
      }
      this.disposeEntry(entry);
      this.emit(entry, {
        eventType: "status",
        status: "stopped",
        reason: "stopped",
      });
      entry.listeners.clear();
    }
  }

  private async startProvider(id: string, entry: SubscriptionEntry): Promise<void> {
    this.emit(entry, {
      eventType: "status",
      status: "connecting",
      reason: "provider-connecting",
    });

    try {
      const dispose = await this.provider.connect(
        entry.key,
        entry.generation,
        payload => {
          if (this.entries.get(id) !== entry || entry.closing) return;
          this.emit(entry, payload);
        },
      );

      if (this.entries.get(id) !== entry || entry.closing) {
        dispose();
        return;
      }

      if (typeof dispose !== "function") {
        throw new Error("Market stream provider returned an invalid disposer");
      }
      entry.dispose = dispose;
      this.emit(entry, {
        eventType: "status",
        status: "live",
        reason: "provider-ready",
      });
    } catch (error) {
      if (this.entries.get(id) === entry) this.entries.delete(id);
      entry.closing = true;
      throw error;
    }
  }

  private createUnsubscribe(
    id: string,
    entry: SubscriptionEntry,
    listener: MarketStreamListener,
  ): () => void {
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      entry.listeners.delete(listener);
      if (entry.listeners.size !== 0) return;

      entry.closing = true;
      if (this.entries.get(id) === entry) this.entries.delete(id);
      void entry.ready.finally(() => this.disposeEntry(entry));
    };
  }

  private disposeEntry(entry: SubscriptionEntry): void {
    const dispose = entry.dispose;
    entry.dispose = null;
    if (!dispose) return;
    try {
      dispose();
    } catch {
      // Cleanup must not affect other subscribers or shutdown.
    }
  }

  private emit(entry: SubscriptionEntry, payload: MarketStreamPayload): void {
    if (!isValidStreamTimestamp(payload.sourceEventTime)) return;
    if (payload.eventType === "candle" && (
      !Number.isSafeInteger(payload.candle.openTime) ||
      payload.candle.openTime < 0 ||
      typeof payload.isFinal !== "boolean"
    )) return;

    const event: MarketStreamEvent = {
      ...entry.key,
      ...payload,
      schemaVersion: 1,
      sourceEventTime: payload.sourceEventTime ?? null,
      receivedAt: this.now(),
      connectionGeneration: entry.generation,
    };

    for (const listener of [...entry.listeners]) {
      try {
        listener(event);
      } catch {
        // One consumer must never interrupt delivery to other consumers.
      }
    }
  }
}
