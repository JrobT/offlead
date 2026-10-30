import type { Env } from '../env';
import {
  GRACE_SECONDS,
  globalKey,
  logUnavailable,
  readCounter,
  windowOf,
  type ConsumeResult,
} from './counters';

/**
 * The persistent limits (SPEC F14), in D1. All of them are global: no limit
 * counts a person, an install or an address (decision 67). Abuse can use up
 * a cap and so cost availability until 00:00 UTC, never money.
 */
export const LIMITS = {
  /** ORS calls per UTC day, all callers: the key allows 2,000, this leaves a margin. */
  orsDailyBudget: 1800,
  /**
   * GraphHopper calls per UTC day, all callers. The host is our own
   * fixed-price server (Oracle Always Free, decision 69), so this only spreads
   * load: it is sized so that the loops cap, not this, is what stops loads
   * (`loopsDailyRows` / 2 charged calls of `GRAPHHOPPER_POOL` = 450k; spend.test.ts).
   * 450k round trips at 10 to 30 ms is about 2 to 4 core-hours a day of the box's
   * 96, and at about 12 KB each 5 GB a day of Oracle's 10 TB a month free outbound.
   * On a metered host (GRAPHHOPPER_METERED) lower it with GRAPHHOPPER_DAILY_BUDGET.
   */
  graphHopperDailyBudget: 450_000,
  /**
   * R2 reads (GET /data cache misses and object lookups) per UTC day, all
   * callers; fails closed. Each read writes 1 D1 row (the global counter), so
   * 3,000 reads are 3k of D1's 100k free writes a day (`dailyWriteBudget`).
   * 3,000 x 31 = 93k R2 reads a month, far under the 10M free Class B.
   * Normal use misses far less: a range is read from R2 once per data centre
   * per build, then served from the cache.
   */
  dataR2DailyBudget: 3_000,
  /**
   * Global daily caps (all callers, per UTC day) on the work that writes D1,
   * sized together so that, even when every cap is hit on the same day, the
   * rows written stay under D1's free 100k a day (`dailyWriteBudget`, checked
   * in test/spend.test.ts). Hitting a cap turns that endpoint away until
   * 00:00 UTC; the others keep working.
   *
   * Loops and events count the D1 rows they really write (review M1): a
   * load costs 6 rows, and 12 with both its follow-ups (LOOPS_WORST_ROWS), so
   * 30,000 rows serve 2,500 to 5,000 loads. Each call needs room for its worst case
   * before it runs, and is charged what it wrote.
   */
  loopsDailyRows: 30_000,
  /**
   * Reports are charged their worst case up front (REPORT_WRITES): 7,600 rows
   * is 633 reports. Events are charged the rows they write; telemetry is the
   * first thing a busy day stops (T31 S-3), so it has the smallest budget.
   */
  reportsDailyWrites: 7_600,
  /**
   * Reports one park may receive in a UTC day, from everyone (security audit
   * L-11): a flood of made-up answers can move one park's tally by at most
   * this much a day. The app itself sends one report per park per day.
   */
  reportsPerParkPerDay: 20,
  eventsDailyWrites: 7_000,
  /**
   * In D1 rows read by the park-scores query; each call counts at least
   * PARK_SCORES_MIN_ROWS, so 1.2M rows is 3,000 calls: one per loop load, as
   * many as the loops cap serves (S4).
   */
  parkScoresDailyRows: 1_200_000,
} as const;

/**
 * Worst-case D1 rows one POST /reports writes: the park's day counter 3 (+1
 * when the cron deletes it), the global counter 1, the report 3 (+1 purge),
 * and a park's first totals row 3 (its position index included).
 */
export const REPORT_WRITES = 12;
/** Worst-case D1 rows of one POST /events call's counter: the global 1. */
export const EVENTS_WRITES_PER_CALL = 1;
/** Worst-case D1 rows per event: a new events_daily row 2 (+1 when the cron deletes it after 13 months). */
export const EVENTS_WRITES_PER_EVENT = 3;
/**
 * Every park-scores call counts at least this many rows read against the
 * daily row budget. A loop-sized box reads about 220 (reports.test.ts), so
 * this is mostly a cap on calls (S4).
 */
export const PARK_SCORES_MIN_ROWS = 400;
/** One router reservation (its global counter): charged to loops for each call. */
export const ROUTER_RESERVATION_ROWS = 1;
/** A request id's row (3 written, 1 when the cron deletes it). */
export const REQUEST_ID_ROWS = 4;
/** A loops follow-up: its claim on the request id 1, its router reservation 1, its charge 1. */
export const LOOPS_FOLLOW_UP_ROWS = 3;
/**
 * Worst-case D1 rows of one POST /loops load: the global counter 1, its
 * router reservation 1, its request id 4, and two follow-ups at 3.
 */
export const LOOPS_WORST_ROWS =
  1 + ROUTER_RESERVATION_ROWS + REQUEST_ID_ROWS + 2 * LOOPS_FOLLOW_UP_ROWS;
/** D1's free plan: rows written per UTC day. Past it, D1 stops (no bill) until 00:00 UTC. */
export const D1_FREE_WRITES_PER_DAY = 100_000;
/** The share of D1's free writes the limits plan for; the rest is margin (races, retries, cron, a parks load). */
export const D1_WRITE_PLAN = 90_000;

/**
 * A whole number of at least 0 from a Worker variable, or undefined when it is
 * unset. Only digits are accepted: `Number.parseInt` would read "1,500",
 * "1e4" or "1.5k" as 1 (review S7). Anything else logs `bad_cap_setting`
 * with the variable's name and counts as unset.
 */
export function wholeSetting(name: string, raw: string | undefined): number | undefined {
  const text = (raw ?? '').trim();
  if (text === '') return undefined;
  if (/^\d+$/.test(text)) return Number(text);
  console.error(JSON.stringify({ cause: 'bad_cap_setting', name }));
  return undefined;
}

/** A limit read from a Worker variable, which may only lower the audited default, never raise it. */
function capSetting(name: keyof Env, env: Env, fallback: number): number {
  const value = wholeSetting(name, env[name] as string | undefined);
  return value === undefined ? fallback : Math.min(value, fallback);
}

/** The scopes that carry a global daily cap. */
export const CAPPED_SCOPES = ['loops', 'reports', 'events', 'park-scores', 'data-r2'] as const;
export type CappedScope = (typeof CAPPED_SCOPES)[number];

export interface GlobalCap {
  /** The cap for today, in the scope's units (rows written, rows read or R2 reads). */
  limit: number;
  /** The units one call with `amount` (events in a batch) needs room for: its worst case. */
  units: (amount: number) => number;
}

export function globalCap(env: Env, scope: CappedScope): GlobalCap {
  switch (scope) {
    case 'loops':
      return {
        limit: capSetting('LOOPS_DAILY_ROWS', env, LIMITS.loopsDailyRows),
        units: () => LOOPS_WORST_ROWS,
      };
    case 'reports':
      return {
        limit: capSetting('REPORTS_DAILY_WRITES', env, LIMITS.reportsDailyWrites),
        units: () => REPORT_WRITES,
      };
    case 'events':
      return {
        limit: capSetting('EVENTS_DAILY_WRITES', env, LIMITS.eventsDailyWrites),
        units: (n) => EVENTS_WRITES_PER_CALL + n * EVENTS_WRITES_PER_EVENT,
      };
    case 'park-scores':
      return {
        limit: capSetting('PARK_SCORES_DAILY_ROWS', env, LIMITS.parkScoresDailyRows),
        units: () => PARK_SCORES_MIN_ROWS,
      };
    case 'data-r2':
      return { limit: dataR2Budget(env), units: (n) => n };
  }
}

/**
 * Whether a scope's global cap has room today for one call's worst case
 * (`amount` events in a batch). One read, no write: the caller charges what
 * the call really cost afterwards (`chargeGlobal`, `recordCharged`), or, for
 * reports, in the same transaction as the report. A refusal says how long
 * until 00:00 UTC. Fails open when D1 is missing or errors (logged): only
 * GET /data's R2 budget fails closed, and it uses `consume` directly.
 */
export async function checkCap(env: Env, scope: CappedScope, amount = 1): Promise<ConsumeResult> {
  const day = windowOf('day');
  const cap = globalCap(env, scope);
  const units = cap.units(amount);
  const retryAfter = Math.max(1, day.endsAt - Math.floor(Date.now() / 1000));
  if (units > cap.limit) return { allowed: false, retryAfter };
  const used = await readCounter(env.DB, globalKey(scope, day));
  if (used === null) return { allowed: true, retryAfter, unavailable: true };
  return { allowed: used + units <= cap.limit, retryAfter };
}

const CHARGE_SQL = `INSERT INTO limit_counters (key, count, expires_at) VALUES (?1, ?2, ?3)
  ON CONFLICT(key) DO UPDATE SET count = count + ?2`;

/** The statement that adds `units` to a scope's global counter for today, with no limit check. */
export function chargeStatement(
  db: D1Database,
  scope: CappedScope,
  units: number,
): D1PreparedStatement {
  const day = windowOf('day');
  return db
    .prepare(CHARGE_SQL)
    .bind(globalKey(scope, day), Math.ceil(units), day.endsAt + GRACE_SECONDS);
}

/**
 * Adds `units` to a scope's global counter for today, with no limit check:
 * for work whose cost is known only afterwards (the rows a call wrote, the
 * rows a park-scores query read). Its own write is 1 row, which callers
 * charging rows include. Failures are swallowed.
 */
export async function chargeGlobal(env: Env, scope: CappedScope, units: number): Promise<void> {
  if (!env.DB || !(units > 0)) return;
  try {
    await chargeStatement(env.DB, scope, units).run();
  } catch (err) {
    logUnavailable(err);
  }
}

/** Charges a park-scores call the rows its query read, and at least PARK_SCORES_MIN_ROWS. */
export function chargeParkScoreReads(env: Env, rowsRead: number | undefined): Promise<void> {
  return chargeGlobal(env, 'park-scores', Math.max(PARK_SCORES_MIN_ROWS, rowsRead ?? 0));
}

export function orsBudget(env: Env): number {
  return capSetting('ORS_DAILY_BUDGET', env, LIMITS.orsDailyBudget);
}

export function graphHopperBudget(env: Env): number {
  return capSetting('GRAPHHOPPER_DAILY_BUDGET', env, LIMITS.graphHopperDailyBudget);
}

export function dataR2Budget(env: Env): number {
  return capSetting('DATA_R2_DAILY_BUDGET', env, LIMITS.dataR2DailyBudget);
}

/** One global counter's use of its cap on a day. */
export interface CapUsage {
  scope: CappedScope | 'ors' | 'graphhopper';
  used: number;
  cap: number;
}

/** The share of a cap at which the daily cron flags it (review M1). */
export const CAP_ALERT_SHARE = 0.5;

/**
 * Every global counter of one UTC day (default: yesterday, the last full day)
 * against its cap, for the daily cron's log. One read of at most 7 rows.
 */
export async function capUsage(env: Env, now = Date.now()): Promise<CapUsage[]> {
  if (!env.DB) return [];
  const day = windowOf('day', now - 86_400_000);
  const caps: [CapUsage['scope'], number][] = [
    ...CAPPED_SCOPES.map((scope): [CappedScope, number] => [scope, globalCap(env, scope).limit]),
    ['ors', orsBudget(env)],
    ['graphhopper', graphHopperBudget(env)],
  ];
  const keys = caps.map(([scope]) => globalKey(scope, day));
  const { results } = await env.DB.prepare(
    `SELECT key, count FROM limit_counters WHERE key IN (${keys.map((_, i) => `?${i + 1}`).join(',')})`,
  )
    .bind(...keys)
    .all<{ key: string; count: number }>();
  const used = new Map(results.map((r) => [r.key, r.count]));
  return caps.map(([scope, cap]) => ({ scope, used: used.get(globalKey(scope, day)) ?? 0, cap }));
}

/**
 * Worst-case D1 rows written per global unit of the caps that are not
 * counted in rows written: each is one increment of a global counter (the
 * day's first is 3 rows and its later delete 1, a few rows a day that the
 * D1_WRITE_PLAN margin covers). Loops, reports and events count rows written:
 * their caps are their write budgets, router reservations included. Measured
 * against the real local D1 in test/spend.test.ts; change both together.
 */
export const WRITES_PER_UNIT = {
  /** The global counter, charged once after the query, per call (PARK_SCORES_MIN_ROWS units). */
  parkScoresPerCall: 1,
  /** The global counter, per R2 read. */
  dataR2: 1,
  /** ORS: the global counter, per reservation (each reserves at least one call). */
  ors: 1,
} as const;

/**
 * The most D1 rows the limits let each scope write in one UTC day, with the
 * caps in force (`env` may only lower them). GraphHopper reservations are
 * inside the loops cap (charged per call); ORS reservations are bounded by
 * the ORS budget, since each reserves at least one call.
 */
export function dailyWriteBudget(env: Env = {} as Env): Record<string, number> {
  const cap = (scope: CappedScope) => globalCap(env, scope).limit;
  return {
    loops: cap('loops'),
    ors: orsBudget(env) * WRITES_PER_UNIT.ors,
    reports: cap('reports'),
    events: cap('events'),
    'park-scores':
      Math.floor(cap('park-scores') / PARK_SCORES_MIN_ROWS) * WRITES_PER_UNIT.parkScoresPerCall,
    'data-r2': cap('data-r2') * WRITES_PER_UNIT.dataR2,
  };
}
