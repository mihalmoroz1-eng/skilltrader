export class InferenceQueueFullError extends Error {
  constructor() {
    super("Local inference queue is full.");
    this.name = "InferenceQueueFullError";
  }
}

export class InferenceQueueCancelledError extends Error {
  constructor() {
    super("Local inference request was cancelled while waiting.");
    this.name = "InferenceQueueCancelledError";
  }
}

type QueueEntry<T> = {
  run: () => Promise<T>;
  deadlineAt: number;
  signal?: AbortSignal;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
  abortListener?: () => void;
};

export class InferenceTaskQueue {
  private readonly pending: QueueEntry<unknown>[] = [];
  private active = false;

  constructor(
    private readonly maxPending = 3,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isInteger(maxPending) || maxPending < 0 || maxPending > 32) {
      throw new RangeError("maxPending must be an integer between 0 and 32.");
    }
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  get isBusy(): boolean {
    return this.active;
  }

  run<T>(task: () => Promise<T>, deadlineAt: number, signal?: AbortSignal): Promise<T> {
    if (!Number.isSafeInteger(deadlineAt) || deadlineAt <= this.now()) {
      return Promise.reject(new Error("Inference deadline has expired."));
    }
    if (signal?.aborted) {
      return Promise.reject(new InferenceQueueCancelledError());
    }
    if (this.active && this.pending.length >= this.maxPending) {
      return Promise.reject(new InferenceQueueFullError());
    }

    return new Promise<T>((resolve, reject) => {
      const entry: QueueEntry<T> = { run: task, deadlineAt, signal, resolve, reject };
      if (signal) {
        entry.abortListener = () => {
          const index = this.pending.indexOf(entry as QueueEntry<unknown>);
          if (index >= 0) {
            this.pending.splice(index, 1);
            reject(new InferenceQueueCancelledError());
          }
        };
        signal.addEventListener("abort", entry.abortListener, { once: true });
      }
      this.pending.push(entry as QueueEntry<unknown>);
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.active) return;
    this.active = true;
    try {
      while (this.pending.length > 0) {
        const entry = this.pending.shift()!;
        if (entry.signal && entry.abortListener) {
          entry.signal.removeEventListener("abort", entry.abortListener);
        }
        if (entry.signal?.aborted) {
          entry.reject(new InferenceQueueCancelledError());
          continue;
        }
        if (entry.deadlineAt <= this.now()) {
          entry.reject(new Error("Inference deadline expired while waiting."));
          continue;
        }
        try {
          entry.resolve(await entry.run());
        } catch (error) {
          entry.reject(error instanceof Error ? error : new Error("Inference task failed."));
        }
      }
    } finally {
      this.active = false;
      if (this.pending.length > 0) void this.drain();
    }
  }
}
