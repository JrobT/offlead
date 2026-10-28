import type { Env } from './env';
import { hmacHex } from './hmac';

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
  /** ORS calls per UTC day from one IP: a share of the budget, so one address cannot drain it. */
  orsDailyIpShare: 100,
  /**
   * R2 reads (GET /data cache misses and object lookups) per UTC day, all
   * callers; fails closed. 20,000 x 31 days = 620k, far under R2's 10M free
   * Class B operations a month even if nothing were cached. Each read also
   * writes 2 D1 counter rows, so at most 40k of D1's 100k free writes a day go
   * to data, leaving the rest for the ORS budget and the other routes.
   * Normal use misses far less: a range is read from R2 once per data centre
   * per build, then served from the cache.
   */
  dataR2DailyBudget: 20_000,
  /** R2 reads per UTC day from one IP: a share of that budget, so one address cannot drain it. */
  dataR2DailyIpShare: 1000,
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

export interface ConsumeResult {
  allowed: boolean;
  /** Seconds until the window ends; only meaningful when not allowed. */
  retryAfter: number;
  /** The counter could not be read (no database, D1 error): the answer is the fail-open or fail-closed default. */
  unavailable?: boolean;
}

/**
 * Adds `amount` to the counter `key` unless that would pass `limit`, in one
 * atomic statement. A refused request does not move the counter.
 *
 * When D1 is missing or errors, the answer is `!failClosed`: counters for
 * fairness fail open (an outage of the counters cannot take the app down),
 * but the ORS budget fails closed (it is what protects a metered key).
 * Only the error name is logged.
 */
export async function consume(
  db: D1Database | undefined,
  key: string,
  amount: number,
  limit: number,
  window: WindowInfo,
  failClosed = false,
): Promise<ConsumeResult> {
  const retryAfter = Math.max(1, window.endsAt - Math.floor(Date.now() / 1000));
  if (amount > limit) return { allowed: false, retryAfter };
  if (!db) return { allowed: !failClosed, retryAfter, unavailable: true };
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
    return { allowed: !failClosed, retryAfter, unavailable: true };
  }
}

/**
 * Per-install and per-IP counters for one scope (e.g. `reports`), over the
 * same window, checked in parallel (one round trip, not two). The subject is
 * stored only as HMAC(LIMITS_SECRET, scope + window + subject): no address or
 * install hash is kept, and the hash changes with every window. The install
 * hash is optional (POST /loops sends it only from T9).
 *
 * Both counters are charged even when one of them refuses, so a request that
 * the install counter turns away still costs its IP.
 *
 * Without LIMITS_SECRET these counters are skipped (open) and an error logged.
 */
export async function consumeSubjects(
  env: Env,
  scope: string,
  kind: WindowKind,
  subjects: { ip: string | undefined; installHash?: string | undefined },
  limits: { ip: number; install: number },
  amount = 1,
): Promise<ConsumeResult> {
  const secret = env.LIMITS_SECRET;
  if (!secret) {
    console.error(JSON.stringify({ cause: 'missing_limits_secret' }));
    return { allowed: true, retryAfter: 0 };
  }
  const window = windowOf(kind);
  const checks: { name: string; subject: string; limit: number }[] = [
    { name: 'ip', subject: subjects.ip ?? 'unknown', limit: limits.ip },
  ];
  if (subjects.installHash) {
    checks.push({ name: 'install', subject: subjects.installHash, limit: limits.install });
  }
  const results = await Promise.all(
    checks.map(async (check) => {
      const hashed = await hmacHex(secret, `${scope}:${window.id}:${check.subject}`, 32);
      return consume(
        env.DB,
        `${scope}-${check.name}:${window.id}:${hashed}`,
        amount,
        check.limit,
        window,
      );
    }),
  );
  const refused = results.filter((r) => !r.allowed);
  return refused.length === 0
    ? { allowed: true, retryAfter: 0 }
    : { allowed: false, retryAfter: Math.max(...refused.map((r) => r.retryAfter)) };
}

function intSetting(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function orsBudget(env: Env): number {
  return intSetting(env.ORS_DAILY_BUDGET, LIMITS.orsDailyBudget);
}

export function orsIpShare(env: Env): number {
  return intSetting(env.ORS_DAILY_IP_SHARE, LIMITS.orsDailyIpShare);
}

export function dataR2Budget(env: Env): number {
  return intSetting(env.DATA_R2_DAILY_BUDGET, LIMITS.dataR2DailyBudget);
}

export function dataR2IpShare(env: Env): number {
  return intSetting(env.DATA_R2_DAILY_IP_SHARE, LIMITS.dataR2DailyIpShare);
}

export interface OrsReservation extends ConsumeResult {
  /** Which limit refused: this address's daily share, or the global budget. */
  refusedBy?: 'ip' | 'global';
}

/**
 * Reserves `calls` ORS requests: first from this IP's daily share, then from
 * the global budget of the UTC day (the ORS quota resets then). All or
 * nothing at each step. **Fails closed**: with no database, no LIMITS_SECRET
 * or a D1 error nothing is allowed, because this is what protects a metered
 * key from being drained.
 */
export async function reserveOrsCalls(
  env: Env,
  calls: number,
  ip: string | undefined,
): Promise<OrsReservation> {
  const window = windowOf('day');
  const secret = env.LIMITS_SECRET;
  if (!secret) {
    console.error(JSON.stringify({ cause: 'missing_limits_secret' }));
    return {
      allowed: false,
      retryAfter: Math.max(1, window.endsAt - Math.floor(Date.now() / 1000)),
      refusedBy: 'global',
    };
  }
  const hashed = await hmacHex(secret, `ors-ip:${window.id}:${ip ?? 'unknown'}`, 32);
  const share = await consume(
    env.DB,
    `ors-ip:${window.id}:${hashed}`,
    calls,
    orsIpShare(env),
    window,
    true,
  );
  // A counter that could not be read is "the service is busy" (503), not "you used your share" (429).
  if (!share.allowed) return { ...share, refusedBy: share.unavailable ? 'global' : 'ip' };
  const global = await consume(env.DB, `ors:${window.id}`, calls, orsBudget(env), window, true);
  return global.allowed ? global : { ...global, refusedBy: 'global' };
}

/** How long a request id's follow-up calls stay free after its charged call (seconds). */
export const REQUEST_ID_TTL_SECONDS = 600;

export interface RequestSubject {
  ip: string | undefined;
  installHash?: string | undefined;
  requestId: string;
}

/**
 * The D1 key for one request id, scoped to the caller (IP and install hash):
 * only an HMAC is stored, so the id, address and hash cannot be read back. A
 * caller whose address changes mid-load is simply charged again.
 */
async function requestIdKey(secret: string, scope: string, s: RequestSubject): Promise<string> {
  const subject = `${s.ip ?? 'unknown'}:${s.installHash ?? ''}:${s.requestId}`;
  return `${scope}-req:${await hmacHex(secret, `${scope}-req:${subject}`, 32)}`;
}

/**
 * True when this call is a free follow-up of a request id that was already
 * charged: its row exists, has not expired, and has been used fewer than
 * `maxCalls` times. The use is counted in the same statement, so parallel
 * calls cannot share one slot. Anything else (a new id, an id used up, an
 * expired one, no LIMITS_SECRET, D1 down) is false, and the caller charges the
 * call as usual: errors fall on the side of charging.
 */
export async function claimFollowUp(
  env: Env,
  scope: string,
  subject: RequestSubject,
  maxCalls: number,
): Promise<boolean> {
  const secret = env.LIMITS_SECRET;
  if (!secret || !env.DB) return false;
  try {
    const key = await requestIdKey(secret, scope, subject);
    const { results } = await env.DB.prepare(
      `UPDATE limit_counters SET count = count + 1
         WHERE key = ?1 AND count < ?2 AND expires_at > ?3
         RETURNING count`,
    )
      .bind(key, maxCalls, Math.floor(Date.now() / 1000))
      .all();
    return results.length > 0;
  } catch (err) {
    console.error(
      JSON.stringify({ cause: 'limits_unavailable', error: err instanceof Error ? err.name : '?' }),
    );
    return false;
  }
}

/**
 * Records a request id whose call has just been charged: from now on its next
 * `maxCalls - 1` calls (within REQUEST_ID_TTL_SECONDS) are free. Re-charging an
 * id that was used up starts it again at 1. Call it only after every limit has
 * allowed the call, so a refused call never earns free follow-ups. Failures
 * are swallowed: the follow-ups are then charged.
 */
export async function recordCharged(
  env: Env,
  scope: string,
  subject: RequestSubject,
): Promise<void> {
  const secret = env.LIMITS_SECRET;
  if (!secret || !env.DB) return;
  try {
    const key = await requestIdKey(secret, scope, subject);
    const expiresAt = Math.floor(Date.now() / 1000) + REQUEST_ID_TTL_SECONDS;
    await env.DB.prepare(
      `INSERT INTO limit_counters (key, count, expires_at) VALUES (?1, 1, ?2)
         ON CONFLICT(key) DO UPDATE SET count = 1, expires_at = ?2`,
    )
      .bind(key, expiresAt)
      .run();
  } catch (err) {
    console.error(
      JSON.stringify({ cause: 'limits_unavailable', error: err instanceof Error ? err.name : '?' }),
    );
  }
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
