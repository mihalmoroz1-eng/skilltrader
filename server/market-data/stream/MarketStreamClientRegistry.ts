/**
 * Tracks per-user SSE clients independently from provider subscriptions.
 * The returned release callback is idempotent so close/finish/backpressure
 * paths can all attempt cleanup safely.
 */
export class MarketStreamClientRegistry {
  private readonly counts = new Map<string, number>();

  constructor(private readonly maxPerUser = 5) {
    if (!Number.isSafeInteger(maxPerUser) || maxPerUser < 1) {
      throw new Error("maxPerUser must be a positive integer");
    }
  }

  getCount(userId: string): number {
    return this.counts.get(userId) ?? 0;
  }

  acquire(userId: string): (() => void) | null {
    if (typeof userId !== "string" || userId.trim().length === 0) {
      throw new Error("A user id is required");
    }

    const current = this.getCount(userId);
    if (current >= this.maxPerUser) return null;
    this.counts.set(userId, current + 1);

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const count = this.getCount(userId);
      if (count <= 1) this.counts.delete(userId);
      else this.counts.set(userId, count - 1);
    };
  }
}
