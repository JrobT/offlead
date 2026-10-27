import type { Env } from './env';

/** The persistent limits (SPEC F14), in D1. The per-minute binding limit lives in `ratelimit.ts`. */
export const LIMITS = {
  /** POST /loops per install hash per hour (F14). */
  loopsPerHourInstall: 30,
  /**
   * POST /loops per IP per hour. Looser than the install limit: a mobile
   * carrier shares one address between many phones, and this only stops one
   * address cycling through install hashes.
   */
  loopsPerHourIp: 120,
  /** POST /route-home per IP per hour (it may fall back to the metered ORS key). */
  routeHomePerHourIp: 60,
  /** POST /reports per day, per install hash and per IP (F14). */
  reportsPerDay: 20,
  /** Events accepted per day per install hash (F14). */
  eventsPerDayInstall: 200,
  /** Events per day per IP: looser, because a carrier shares one address between many phones. */
  eventsPerDayIp: 1000,
  /** ORS calls per UTC day, all callers: the key allows 2,000, this leaves a margin. */
  orsDailyBudget: 1800,
} as const;

export type WindowKind = 'hour' | 'day';
const WINDOW_SECONDS: Record<WindowKind, number> = { hour: 3600, day: 86_400 };
/** Counter rows are kept this long after their window ends, then pruned. */
const GRACE_SECONDS = 86_400;

export interface WindowInfo {
  id: number;
  /** Unix seconds when the window ends. */
  endsAt: number;
}

export function windowOf(kind: WindowKind, now = Date.now()): WindowInfo {
  const size = WINDOW_SECONDS[kind];
  const id = Math.floor(now / 1000 / size);
  return { id, endsAt: (id + 1) * size };
}

/** UTC calendar day, YYYY-MM-DD. */
export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** SHA-256, hex, truncated: used so counters never hold a raw IP address. */
async function subjectHash(subject: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${subject}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface ConsumeResult {
  allowed: boolean;
  /** Seconds until the window ends; only meaningful when not allowed. */
  retryAfter: number;
}

/**
 * Adds `amount` to the counter `key` unless that would pass `limit`, in one
 * atomic statement. A refused request does not move the counter.
 *
 * Fails open: a missing database or a D1 error allows the request (and logs
 * only the error name), so an outage of the counters cannot take the app down.
 * The upstream quotas, the per-minute binding and the ORS circuit breaker are
 * still in front of the expensive calls.
 */
export async function consume(
  db: D1Database | undefined,
  key: string,
  amount: number,
  limit: number,
  window: WindowInfo,
): Promise<ConsumeResult> {
  const retryAfter = Math.max(1, window.endsAt - Math.floor(Date.now() / 1000));
  if (amount > limit) return { allowed: false, retryAfter };
  if (!db) return { allowed: true, retryAfter };
  try {
    const { results } = await db
      .prepare(
        `INSERT INTO limit_counters (key, count, expires_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET count = count + ?2 WHERE count + ?2 <= ?4
         RETURNING count`,
      )
      .bind(key, amount, window.endsAt + GRACE_SECONDS, limit)
      .all();
    return { allowed: results.length > 0, retryAfter };
  } catch (err) {
    console.error(
      JSON.stringify({ cause: 'limits_unavailable', error: err instanceof Error ? err.name : '?' }),
    );
    return { allowed: true, retryAfter };
  }
}

/**
 * Per-install and per-IP counters for one scope (e.g. `reports`), over the
 * same window. The install hash is optional (POST /loops sends it only from
 * T9). Stops at the first refusal; the IP is checked first, so a request the
 * install counter then refuses has still been charged to its IP.
 */
export async function consumeSubjects(
  db: D1Database | undefined,
  scope: string,
  kind: WindowKind,
  subjects: { ip: string | undefined; installHash?: string | undefined },
  limits: { ip: number; install: number },
  amount = 1,
): Promise<ConsumeResult> {
  const window = windowOf(kind);
  const checks: { name: string; subject: string; limit: number }[] = [
    { name: 'ip', subject: subjects.ip ?? 'unknown', limit: limits.ip },
  ];
  if (subjects.installHash) {
    checks.push({ name: 'install', subject: subjects.installHash, limit: limits.install });
  }
  let last: ConsumeResult = { allowed: true, retryAfter: 0 };
  for (const check of checks) {
    const hashed = await subjectHash(check.subject, `${scope}:${window.id}`);
    last = await consume(
      db,
      `${scope}-${check.name}:${window.id}:${hashed}`,
      amount,
      check.limit,
      window,
    );
    if (!last.allowed) return last;
  }
  return last;
}

export function orsBudget(env: Env): number {
  const parsed = Number.parseInt(env.ORS_DAILY_BUDGET ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : LIMITS.orsDailyBudget;
}

/**
 * Reserves `calls` ORS requests from today's global budget (UTC day, as the
 * ORS quota resets). All or nothing: when fewer than `calls` remain the
 * request is refused and the caller answers `upstream_busy`.
 */
export function reserveOrsCalls(env: Env, calls: number): Promise<ConsumeResult> {
  const window = windowOf('day');
  return consume(env.DB, `ors:${window.id}`, calls, orsBudget(env), window);
}

/** Deletes counter rows whose window ended more than a day ago. */
export async function pruneExpired(db: D1Database | undefined): Promise<void> {
  if (!db) return;
  try {
    await db
      .prepare('DELETE FROM limit_counters WHERE expires_at < ?1')
      .bind(Math.floor(Date.now() / 1000))
      .run();
  } catch {
    // Pruning is housekeeping: try again next time.
  }
}

/** Probability that a request also prunes. About one write per 50 requests. */
export const PRUNE_PROBABILITY = 0.02;
