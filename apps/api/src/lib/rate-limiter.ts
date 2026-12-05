export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface Bucket {
  timestamps: number[];
}

/**
 * Bounded in-memory sliding-window rate limiter keyed by endpoint + client key.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.maxEntries = maxEntries;
  }

  check(
    key: string,
    limit: number,
    windowMs: number,
    nowMs = Date.now(),
  ): RateLimitResult {
    const cutoff = nowMs - windowMs;
    const existing = this.buckets.get(key);
    const active = existing
      ? existing.timestamps.filter((ts) => ts > cutoff)
      : [];

    if (active.length >= limit) {
      const oldest = active[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      this.buckets.set(key, { timestamps: active });
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    active.push(nowMs);
    if (!existing && this.buckets.size >= this.maxEntries) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) {
        this.buckets.delete(oldestKey);
      }
    }
    this.buckets.set(key, { timestamps: active });
    return {
      allowed: true,
      remaining: Math.max(0, limit - active.length),
      retryAfterSeconds: 0,
    };
  }
}
