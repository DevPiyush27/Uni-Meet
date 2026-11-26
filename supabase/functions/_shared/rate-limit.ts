export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export interface RateLimitRecord {
  readonly window_started_at: string;
  readonly hit_count: number;
  readonly blocked_until: string | null;
}

/**
 * Pure sliding/fixed window evaluation with exponential cooldown on repeated hits.
 */
export function evaluateRateLimitState(
  existing: RateLimitRecord | null,
  maxHits: number,
  windowSeconds: number,
  blockSeconds: number,
  now: Date = new Date()
): {
  decision: RateLimitDecision;
  nextState: {
    window_started_at: string;
    hit_count: number;
    blocked_until: string | null;
    updated_at: string;
  };
} {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  if (existing?.blocked_until) {
    const blockedMs = Date.parse(existing.blocked_until);
    if (blockedMs > nowMs) {
      return {
        decision: {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((blockedMs - nowMs) / 1000)),
        },
        nextState: {
          window_started_at: existing.window_started_at,
          hit_count: existing.hit_count,
          blocked_until: existing.blocked_until,
          updated_at: nowIso,
        },
      };
    }
  }

  const windowStartMs = existing ? Date.parse(existing.window_started_at) : 0;
  const inWindow = existing !== null && nowMs - windowStartMs < windowSeconds * 1000;
  const nextCount = inWindow ? existing.hit_count + 1 : 1;
  const nextWindowStart = inWindow ? existing.window_started_at : nowIso;

  if (nextCount > maxHits) {
    const blockedUntil = new Date(nowMs + blockSeconds * 1000).toISOString();
    return {
      decision: { allowed: false, retryAfterSeconds: blockSeconds },
      nextState: {
        window_started_at: nextWindowStart,
        hit_count: nextCount,
        blocked_until: blockedUntil,
        updated_at: nowIso,
      },
    };
  }

  return {
    decision: { allowed: true, retryAfterSeconds: 0 },
    nextState: {
      window_started_at: nextWindowStart,
      hit_count: nextCount,
      blocked_until: null,
      updated_at: nowIso,
    },
  };
}

/**
 * Computes exponential backoff in seconds after failed OTP guesses (2s, 4s, 8s, 16s, 32s).
 */
export function computeOtpBackoffSeconds(failedAttempts: number): number {
  if (failedAttempts <= 0) return 0;
  return Math.min(60, 2 ** failedAttempts);
}
