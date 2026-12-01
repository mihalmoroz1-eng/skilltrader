import { describe, expect, it, vi } from "vitest";
import {
  InferenceQueueCancelledError,
  InferenceQueueFullError,
  InferenceTaskQueue,
} from "../src/InferenceTaskQueue";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe("InferenceTaskQueue", () => {
  it("runs tasks FIFO and never overlaps model calls", async () => {
    const queue = new InferenceTaskQueue(3, () => 1_000);
    const first = deferred<void>();
    const order: string[] = [];
    const one = queue.run(async () => {
      order.push("first-start");
      await first.promise;
      order.push("first-end");
      return 1;
    }, 5_000);
    const two = queue.run(async () => {
      order.push("second");
      return 2;
    }, 5_000);
    const three = queue.run(async () => {
      order.push("third");
      return 3;
    }, 5_000);

    await Promise.resolve();
    expect(order).toEqual(["first-start"]);
    first.resolve();
    await expect(Promise.all([one, two, three])).resolves.toEqual([1, 2, 3]);
    expect(order).toEqual(["first-start", "first-end", "second", "third"]);
  });

  it("bounds the waiting queue while allowing one active task", async () => {
    const queue = new InferenceTaskQueue(1, () => 1_000);
    const first = deferred<void>();
    const active = queue.run(async () => {
      await first.promise;
      return "active";
    }, 5_000);
    const waiting = queue.run(async () => "waiting", 5_000);

    await expect(queue.run(async () => "overflow", 5_000))
      .rejects.toBeInstanceOf(InferenceQueueFullError);
    first.resolve();
    await expect(Promise.all([active, waiting])).resolves.toEqual(["active", "waiting"]);
  });

  it("removes a cancelled task before it reaches the model", async () => {
    const queue = new InferenceTaskQueue(2, () => 1_000);
    const first = deferred<void>();
    const controller = new AbortController();
    const active = queue.run(async () => {
      await first.promise;
      return "active";
    }, 5_000);
    const cancelled = queue.run(async () => "must-not-run", 5_000, controller.signal);
    controller.abort();

    await expect(cancelled).rejects.toBeInstanceOf(InferenceQueueCancelledError);
    first.resolve();
    await expect(active).resolves.toBe("active");
    expect(queue.pendingCount).toBe(0);
  });

  it("rejects a task whose deadline expires in the waiting queue", async () => {
    let now = 1_000;
    const queue = new InferenceTaskQueue(2, () => now);
    const first = deferred<void>();
    const active = queue.run(async () => {
      await first.promise;
      return "active";
    }, 5_000);
    const expired = queue.run(async () => "must-not-run", 1_500);
    now = 1_501;
    first.resolve();

    await expect(active).resolves.toBe("active");
    await expect(expired).rejects.toThrow("deadline expired while waiting");
  });

  it("validates queue capacity and immediate deadlines", async () => {
    expect(() => new InferenceTaskQueue(-1)).toThrow(RangeError);
    const queue = new InferenceTaskQueue(1, () => 2_000);
    await expect(queue.run(async () => 1, 2_000)).rejects.toThrow("deadline has expired");
  });
});
