import { ipv6Prefix64 } from '../guards';

export type WindowKind = 'hour' | 'day';
const WINDOW_SECONDS: Record<WindowKind, number> = { hour: 3600, day: 86_400 };
/** Counter rows are kept this long after their window ends, then pruned. */
export const GRACE_SECONDS = 86_400;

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
  /** D1 rows the statement wrote, plus 1 for a new row's later delete by the cron. */
  rows?: number;
}

/**
 * The address a limit counts against: IPv4 as it is, IPv6 as its /64
 * (`ipv6Prefix64`, T31 S-1). `clientIp` already returns that; this repeats it
 * for callers that pass a raw address, and keeps an already-cut `…::/64`.
 */
export function limitSubjectIp(ip: string | undefined): string {
  const raw = (ip ?? '').trim().toLowerCase();
  if (!raw) return 'unknown';
  return raw.endsWith('::/64') ? raw : (ipv6Prefix64(raw) ?? raw);
}

/** Reads a counter: its count (0 when absent), or null when D1 is missing or errors. */
export async function readCounter(db: D1Database | undefined, key: string): Promise<number | null> {
  if (!db) return null;
  try {
    const row = await db
      .prepare('SELECT count FROM limit_counters WHERE key = ?1')
      .bind(key)
      .first<{ count: number }>();
    return row?.count ?? 0;
  } catch (err) {
    logUnavailable(err);
    return null;
  }
}

/**
 * A second counter that must also have room: the scope's global counter,
 * checked inside the same statement as a per-subject counter, so a spent
 * global cap refuses with no row written and no extra round trip.
 */
export interface Gate {
  key: string;
  units: number;
  limit: number;
}

const CONSUME_SQL = `INSERT INTO limit_counters (key, count, expires_at)
  SELECT ?1, ?2, ?3 WHERE ?5 IS NULL
    OR COALESCE((SELECT g.count FROM limit_counters g WHERE g.key = ?5), 0) + ?6 <= ?7
  ON CONFLICT(key) DO UPDATE SET count = count + ?2
  WHERE count + ?2 <= ?4 AND (?5 IS NULL
    OR COALESCE((SELECT g.count FROM limit_counters g WHERE g.key = ?5), 0) + ?6 <= ?7)
  RETURNING count`;

export function consumeStatement(
  db: D1Database,
  key: string,
  amount: number,
  limit: number,
  window: WindowInfo,
  gate?: Gate,
): D1PreparedStatement {
  return db
    .prepare(CONSUME_SQL)
    .bind(
      key,
      amount,
      window.endsAt + GRACE_SECONDS,
      limit,
      gate?.key ?? null,
      gate?.units ?? 0,
      gate?.limit ?? 0,
    );
}

export function logUnavailable(err: unknown): void {
  console.error(
    JSON.stringify({ cause: 'limits_unavailable', error: err instanceof Error ? err.name : '?' }),
  );
}

/**
 * Adds `amount` to the counter `key` unless that would pass `limit` (or the
 * `gate` counter has no room for `gate.units`), in one atomic statement. A
 * refused request does not move the counter and writes no D1 row (measured in
 * test/spend.test.ts): a new counter is 3 rows written (the row and its two
 * indexes), an increment 1, a refusal 0.
 *
 * When D1 is missing or errors, the answer is `!failClosed`, marked
 * `unavailable`: counters for fairness fail open (an outage of the counters
 * cannot take the app down), and so do the router budgets (neither router can
 * bill; they cap calls per isolate instead). Only the R2 read budget of
 * GET /data fails closed, because R2 can bill. Only the error name is logged.
 */
export async function consume(
  db: D1Database | undefined,
  key: string,
  amount: number,
  limit: number,
  window: WindowInfo,
  failClosed = false,
  gate?: Gate,
): Promise<ConsumeResult> {
  const retryAfter = Math.max(1, window.endsAt - Math.floor(Date.now() / 1000));
  if (amount > limit) return { allowed: false, retryAfter };
  if (!db) return { allowed: !failClosed, retryAfter, unavailable: true };
  try {
    const result = await consumeStatement(db, key, amount, limit, window, gate).all();
    return { allowed: result.results.length > 0, retryAfter, rows: counterRows(result, amount) };
  } catch (err) {
    logUnavailable(err);
    return { allowed: !failClosed, retryAfter, unavailable: true };
  }
}

/**
 * The D1 rows a counter statement wrote over its life: what D1 reports (3 for
 * a new row with its two indexes, 1 for an increment, 0 for a refusal), plus
 * 1 for a new row, which the daily cron deletes later. A new row is the one
 * whose count is just `amount`.
 */
export function counterRows(result: D1Result, amount: number): number {
  const row = result.results[0] as { count?: number } | undefined;
  if (!row) return 0;
  const fresh = row.count === amount;
  return (result.meta?.rows_written ?? (fresh ? 3 : 1)) + (fresh ? 1 : 0);
}

/** True when the gate counter has no room for its units (read after a refusal, to name the limit). */
export async function gateFull(db: D1Database | undefined, gate: Gate): Promise<boolean> {
  const used = await readCounter(db, gate.key);
  return used === null || used + gate.units > gate.limit;
}

/** The global counter of a scope for today (also the key GET /data and the ORS budget use). */
export function globalKey(scope: string, day: WindowInfo): string {
  return `${scope}:${day.id}`;
}

/**
 * Deletes counter rows whose window ended more than a day ago. Run by the
 * daily cron only (src/retention.ts), not on requests: a prune on the request
 * path was one more subrequest on the busiest path. Returns the rows deleted,
 * or -1 when it failed (logged by the cron, N10); it tries again next day.
 */
export async function pruneExpired(db: D1Database | undefined): Promise<number> {
  if (!db) return 0;
  try {
    const result = await db
      .prepare('DELETE FROM limit_counters WHERE expires_at < ?1')
      .bind(Math.floor(Date.now() / 1000))
      .run();
    return result.meta.changes ?? 0;
  } catch (err) {
    logUnavailable(err);
    return -1;
  }
}
