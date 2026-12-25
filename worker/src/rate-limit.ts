export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface WindowBucket {
  timestamps: number[];
}

/**
 * Lightweight in-memory fallback rate limiter used in local tests or when
 * Cloudflare's native Rate Limiting binding is unavailable.
 */
export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, WindowBucket>();
  private readonly limitCount: number;
  private readonly periodMs: number;

  constructor(limitCount: number, periodSeconds: number) {
    this.limitCount = limitCount;
    this.periodMs = periodSeconds * 1000;
  }

  async limit(options: { key: string }): Promise<{ success: boolean }> {
    const now = Date.now();
    const cutoff = now - this.periodMs;
    const entry = this.buckets.get(options.key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

    if (entry.timestamps.length >= this.limitCount) {
      this.buckets.set(options.key, entry);
      return { success: false };
    }

    entry.timestamps.push(now);
    this.buckets.set(options.key, entry);

    // Opportunistic cap to prevent unbounded memory growth
    if (this.buckets.size > 2000) {
      for (const [k, v] of this.buckets) {
        if (v.timestamps.length === 0 || v.timestamps[v.timestamps.length - 1]! <= cutoff) {
          this.buckets.delete(k);
        }
      }
    }

    return { success: true };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds?: number;
}

export async function checkRateLimit(
  binding: RateLimitBinding | undefined,
  fallback: InMemoryRateLimiter,
  key: string,
  periodSeconds: number,
): Promise<RateLimitCheckResult> {
  const limiter = binding ?? fallback;
  const result = await limiter.limit({ key });
  if (!result.success) {
    return { allowed: false, retryAfterSeconds: periodSeconds };
  }
  return { allowed: true };
}
