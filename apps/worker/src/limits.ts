import type { MiddlewareHandler } from 'hono';
import type { Env } from './env';
import { apiError, ipv6Prefix64, logLine } from './guards';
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
  /** GET /park-scores per IP per day (one call per loop load). */
  parkScoresPerDayIp: 300,
  /** GET /geocode lookups that miss the cache (and so reach postcodes.io), per IP per day. */
  geocodeMissesPerDayIp: 60,
  /** ORS calls per UTC day, all callers: the key allows 2,000, this leaves a margin. */
  orsDailyBudget: 1800,
  /** ORS calls per UTC day from one IP: a share of the budget, so one address cannot drain it. */
  orsDailyIpShare: 100,
  /**
   * GraphHopper calls per UTC day, all callers; fails closed. The host is not
   * chosen yet: on a fixed-price server this only spreads load, on a metered
   * one it is what caps the bill (31 x 30k = 930k requests a month at most).
   */
  graphHopperDailyBudget: 30_000,
  /**
   * R2 reads (GET /data cache misses and object lookups) per UTC day, all
   * callers; fails closed. Each read writes up to 5 D1 rows (a new per-IP
   * counter is 3, its deletion a day later 1, the global counter 1), so 3,000
   * reads are at most 15k of D1's 100k free writes a day (`dailyWriteBudget`).
   * 3,000 x 31 = 93k R2 reads a month, far under the 10M free Class B.
   * Normal use misses far less: a range is read from R2 once per data centre
   * per build, then served from the cache.
   */
  dataR2DailyBudget: 3_000,
  /** R2 reads per UTC day from one IP: a share of that budget, so one address cannot drain it. */
  dataR2DailyIpShare: 300,
  /**
   * Global daily caps (all callers, per UTC day) on the work that writes D1:
   * each endpoint's counters and rows. Sized together so that, even when an
   * attacker with fresh addresses and install hashes hits every cap on the
   * same day, the rows written stay under D1's free 100k a day
   * (`dailyWriteBudget`, checked in test/spend.test.ts). Hitting a cap turns
   * that endpoint away (429) until 00:00 UTC; the others keep working.
   */
  loopsDailyBudget: 1_500,
  routeHomeDailyBudget: 600,
  /**
   * Telemetry and reports have their own daily budgets of D1 rows written
   * (T31 S-3): each call is charged its worst case up front (REPORT_WRITES,
   * EVENTS_WRITES_PER_CALL + EVENTS_WRITES_PER_EVENT per event), so neither
   * can starve the ORS and data budgets, whatever labels or install hashes
   * an attacker makes up. 7,600 rows is 400 reports (19 rows each since the
   * PRIV-02 guard table; it was 6,800 at 17).
   */
  reportsDailyWrites: 7_600,
  eventsDailyWrites: 15_000,
  /** In D1 rows read by the park-scores query (each call counts at least PARK_SCORES_MIN_ROWS). */
  parkScoresDailyRows: 1_200_000,
  /** Cache misses sent to postcodes.io. */
  geocodeDailyBudget: 600,
} as const;

/**
 * Worst-case D1 rows one POST /reports writes: IP 4, install 4, global 1, the
 * day's guard 2 (+1 when the cron deletes it), the report 3 (+1 purge), and a
 * park's first totals row 3 (its position index included).
 */
export const REPORT_WRITES = 19;
/** Worst-case D1 rows of one POST /events call's counters: IP 4, install 4, global 1. */
export const EVENTS_WRITES_PER_CALL = 9;
/** Worst-case D1 rows per event: events_seen 1 (+1 when the cron deletes it, PRIV-11), a new events_daily row 2, the installs update 1. */
export const EVENTS_WRITES_PER_EVENT = 5;
/** Every park-scores call counts at least this many rows read against the daily row budget. */
export const PARK_SCORES_MIN_ROWS = 1_000;
/** D1's free plan: rows written per UTC day. Past it, D1 stops (no bill) until 00:00 UTC. */
export const D1_FREE_WRITES_PER_DAY = 100_000;
/** The share of D1's free writes the limits plan for; the rest is margin (races, retries, cron). */
export const D1_WRITE_PLAN = 90_000;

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
async function readCounter(db: D1Database | undefined, key: string): Promise<number | null> {
  if (!db) return null;
  try {
    const row = await db
      .prepare('SELECT count FROM limit_counters WHERE key = ?1')
      .bind(key)
      .first<{ count: number }>();
    return row?.count ?? 0;
  } catch (err) {
    console.error(
      JSON.stringify({ cause: 'limits_unavailable', error: err instanceof Error ? err.name : '?' }),
    );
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

function consumeStatement(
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

function logUnavailable(err: unknown): void {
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
    const { results } = await consumeStatement(db, key, amount, limit, window, gate).all();
    return { allowed: results.length > 0, retryAfter };
  } catch (err) {
    logUnavailable(err);
    return { allowed: !failClosed, retryAfter, unavailable: true };
  }
}

/** True when the gate counter has no room for its units (read after a refusal, to name the limit). */
async function gateFull(db: D1Database | undefined, gate: Gate): Promise<boolean> {
  const used = await readCounter(db, gate.key);
  return used === null || used + gate.units > gate.limit;
}

/** A limit read from a Worker variable, which may only lower the audited default, never raise it. */
function capSetting(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, fallback) : fallback;
}

/** The scopes that carry a global daily cap, read by `consumeSubjects`. */
export type CappedScope =
  'loops' | 'route-home' | 'reports' | 'events' | 'park-scores' | 'geocode' | 'data-r2';

interface GlobalCap {
  /** The cap for today, in the scope's units. */
  limit: number;
  /** Units charged per call, on top of `amount x perAmount`. */
  perCall: number;
  /** Units charged per unit of `amount` (park-scores counts rows read, not calls). */
  perAmount: number;
  /** False when the caller charges the global counter itself (GET /data): only the gate is checked here. */
  charge: boolean;
}

export function globalCap(env: Env, scope: string): GlobalCap | null {
  const cap = (limit: number, perCall = 0, perAmount = 1, charge = true): GlobalCap => ({
    limit,
    perCall,
    perAmount,
    charge,
  });
  switch (scope) {
    case 'loops':
      return cap(capSetting(env.LOOPS_DAILY_BUDGET, LIMITS.loopsDailyBudget));
    case 'route-home':
      return cap(capSetting(env.ROUTE_HOME_DAILY_BUDGET, LIMITS.routeHomeDailyBudget));
    case 'reports':
      return cap(capSetting(env.REPORTS_DAILY_WRITES, LIMITS.reportsDailyWrites), REPORT_WRITES, 0);
    case 'events':
      return cap(
        capSetting(env.EVENTS_DAILY_WRITES, LIMITS.eventsDailyWrites),
        EVENTS_WRITES_PER_CALL,
        EVENTS_WRITES_PER_EVENT,
      );
    case 'park-scores':
      return cap(
        capSetting(env.PARK_SCORES_DAILY_ROWS, LIMITS.parkScoresDailyRows),
        PARK_SCORES_MIN_ROWS,
        0,
      );
    case 'geocode':
      return cap(capSetting(env.GEOCODE_DAILY_BUDGET, LIMITS.geocodeDailyBudget));
    case 'data-r2':
      return cap(dataR2Budget(env), 0, 1, false);
    default:
      return null;
  }
}

/** The global counter of a scope for today (also the key GET /data and the ORS budget use). */
function globalKey(scope: string, day: WindowInfo): string {
  return `${scope}:${day.id}`;
}

export interface SubjectsResult extends ConsumeResult {
  /** Which limit refused, when one did. */
  refusedBy?: 'ip' | 'install' | 'global';
}

/**
 * Per-IP, per-install and global counters for one scope (e.g. `reports`).
 * The subject is stored only as HMAC(LIMITS_SECRET, scope + window +
 * subject): no address or install hash is kept, and the hash changes with
 * every window. The install hash is optional.
 *
 * Two D1 round trips, cheapest refusal first, so a refused request writes as
 * little as possible:
 * 1. the IP counter, in one statement with a check that the scope's global
 *    daily cap (`globalCap`) has room. Either refusal writes nothing, and the
 *    install counter is not touched (rotating install hashes from one address
 *    costs no rows);
 * 2. the global counter and the install counter, in one batch. A request the
 *    install counter turns away still costs its IP and the global counter.
 *
 * So the rows any scope can write in a day are bounded by its global cap
 * (`dailyWriteBudget`). Counters fail open on a D1 error. Without
 * LIMITS_SECRET the IP and install counters are skipped (open) and an error
 * logged; the global cap still applies.
 */
export async function consumeSubjects(
  env: Env,
  scope: string,
  kind: WindowKind,
  subjects: { ip: string | undefined; installHash?: string | undefined },
  limits: { ip: number; install: number },
  amount = 1,
): Promise<SubjectsResult> {
  const db = env.DB;
  const window = windowOf(kind);
  const day = windowOf('day');
  const cap = globalCap(env, scope);
  const gate: Gate | undefined = cap
    ? { key: globalKey(scope, day), units: cap.perCall + amount * cap.perAmount, limit: cap.limit }
    : undefined;
  const refuse = (refusedBy: SubjectsResult['refusedBy'], w: WindowInfo): SubjectsResult => ({
    allowed: false,
    retryAfter: Math.max(1, w.endsAt - Math.floor(Date.now() / 1000)),
    refusedBy,
  });
  if (gate && gate.units > gate.limit) return refuse('global', day);

  const secret = env.LIMITS_SECRET;
  const subjectKey = async (name: string, subject: string) =>
    `${scope}-${name}:${window.id}:${await hmacHex(secret!, `${scope}:${window.id}:${subject}`, 32)}`;

  // 1. The IP counter, gated on the global cap.
  if (secret) {
    const ipKey = await subjectKey('ip', limitSubjectIp(subjects.ip));
    const ip = await consume(db, ipKey, amount, limits.ip, window, false, gate);
    if (!ip.allowed) {
      return gate && (await gateFull(db, gate)) ? refuse('global', day) : refuse('ip', window);
    }
  } else {
    console.error(JSON.stringify({ cause: 'missing_limits_secret' }));
    const used = gate ? await readCounter(db, gate.key) : null;
    if (gate && used !== null && used + gate.units > gate.limit) return refuse('global', day);
  }

  // 2. The global counter and the install counter, in one round trip.
  const installKey =
    secret && subjects.installHash ? await subjectKey('install', subjects.installHash) : null;
  const charges: { name: 'global' | 'install'; key: string; units: number; limit: number }[] = [];
  if (gate && cap?.charge) charges.push({ name: 'global', ...gate, units: gate.units });
  if (installKey) {
    if (amount > limits.install) return refuse('install', window);
    charges.push({ name: 'install', key: installKey, units: amount, limit: limits.install });
  }
  if (!db || charges.length === 0) return { allowed: true, retryAfter: 0 };
  try {
    const results = await db.batch(
      charges.map((ch) =>
        consumeStatement(db, ch.key, ch.units, ch.limit, ch.name === 'global' ? day : window),
      ),
    );
    const refused = charges.find((_, i) => (results[i]?.results.length ?? 0) === 0);
    if (refused) return refuse(refused.name, refused.name === 'global' ? day : window);
  } catch (err) {
    logUnavailable(err);
  }
  return { allowed: true, retryAfter: 0 };
}

/**
 * Adds `units` to a scope's global counter for today, with no limit check:
 * for work whose cost is known only afterwards (the rows a park-scores query
 * read beyond the PARK_SCORES_MIN_ROWS already charged). One row written.
 * Failures are swallowed.
 */
export async function chargeGlobal(env: Env, scope: string, units: number): Promise<void> {
  if (!env.DB || !(units > 0)) return;
  const day = windowOf('day');
  try {
    await env.DB.prepare(
      `INSERT INTO limit_counters (key, count, expires_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET count = count + ?2`,
    )
      .bind(globalKey(scope, day), Math.ceil(units), day.endsAt + GRACE_SECONDS)
      .run();
  } catch (err) {
    console.error(
      JSON.stringify({ cause: 'limits_unavailable', error: err instanceof Error ? err.name : '?' }),
    );
  }
}

/** The rows a park-scores query read beyond what its call was charged up front. */
export function chargeParkScoreReads(env: Env, rowsRead: number | undefined): Promise<void> {
  return chargeGlobal(env, 'park-scores', (rowsRead ?? 0) - PARK_SCORES_MIN_ROWS);
}

export function orsBudget(env: Env): number {
  return capSetting(env.ORS_DAILY_BUDGET, LIMITS.orsDailyBudget);
}

export function orsIpShare(env: Env): number {
  return capSetting(env.ORS_DAILY_IP_SHARE, LIMITS.orsDailyIpShare);
}

export function graphHopperBudget(env: Env): number {
  return capSetting(env.GRAPHHOPPER_DAILY_BUDGET, LIMITS.graphHopperDailyBudget);
}

export function dataR2Budget(env: Env): number {
  return capSetting(env.DATA_R2_DAILY_BUDGET, LIMITS.dataR2DailyBudget);
}

export function dataR2IpShare(env: Env): number {
  return capSetting(env.DATA_R2_DAILY_IP_SHARE, LIMITS.dataR2DailyIpShare);
}

export interface OrsReservation extends ConsumeResult {
  /** Which limit refused: this address's daily share, or the global budget. */
  refusedBy?: 'ip' | 'global';
}

/**
 * Calls a minute each isolate may make to a router while that router's daily
 * budget fails open (its D1 counter cannot be read): a best-effort guard per
 * isolate, like the breakers. ORS also enforces its own 2,000 a day and 40 a
 * minute, at $0 (no payment method).
 */
export const FAIL_OPEN_PER_MINUTE: Readonly<Record<'ors' | 'graphhopper', number>> = {
  ors: 20,
  graphhopper: 240,
};

const failOpenWindows = new Map<'ors' | 'graphhopper', { minute: number; used: number }>();

/** Forgets the per-isolate fail-open counts (tests). */
export function resetFailOpenBudgets(): void {
  failOpenWindows.clear();
}

/**
 * The answer when a router budget's counter cannot be read: allowed while this
 * isolate has made fewer than FAIL_OPEN_PER_MINUTE calls this minute, else
 * "busy" (503). Logs the budget's name only: no address, no coordinates.
 */
function failOpen(
  budget: 'ors' | 'graphhopper',
  calls: number,
  retryAfter: number,
): OrsReservation {
  console.error(JSON.stringify({ cause: 'limits_unavailable', budget, failOpen: true }));
  const minute = Math.floor(Date.now() / 60_000);
  const w = failOpenWindows.get(budget);
  const used = w && w.minute === minute ? w.used : 0;
  if (used + calls > FAIL_OPEN_PER_MINUTE[budget]) {
    return { allowed: false, retryAfter: 60, refusedBy: 'global', unavailable: true };
  }
  failOpenWindows.set(budget, { minute, used: used + calls });
  return { allowed: true, retryAfter, unavailable: true };
}

/**
 * Reserves `calls` ORS requests: first from this IP's daily share, then from
 * the global budget of the UTC day (the ORS quota resets then). All or
 * nothing at each step. The share's statement also checks that the global
 * budget has room, so a spent budget refuses with no D1 write.
 *
 * **Fails open** (review M2): with no database, no LIMITS_SECRET or a D1
 * error, calls are allowed up to FAIL_OPEN_PER_MINUTE per isolate. The key
 * has no payment method (docs/audits/spend.md), so failing closed would
 * protect no money and would stop routing for everyone until D1 is back.
 */
export async function reserveOrsCalls(
  env: Env,
  calls: number,
  ip: string | undefined,
): Promise<OrsReservation> {
  const window = windowOf('day');
  const retryAfter = Math.max(1, window.endsAt - Math.floor(Date.now() / 1000));
  const secret = env.LIMITS_SECRET;
  if (!secret) {
    console.error(JSON.stringify({ cause: 'missing_limits_secret' }));
    return failOpen('ors', calls, retryAfter);
  }
  const gate: Gate = { key: globalKey('ors', window), units: calls, limit: orsBudget(env) };
  const subject = limitSubjectIp(ip);
  const hashed = await hmacHex(secret, `ors-ip:${window.id}:${subject}`, 32);
  const ipKey = `ors-ip:${window.id}:${hashed}`;
  const share = await consume(env.DB, ipKey, calls, orsIpShare(env), window, false, gate);
  if (share.unavailable) return failOpen('ors', calls, retryAfter);
  if (!share.allowed) {
    return { ...share, refusedBy: (await gateFull(env.DB, gate)) ? 'global' : 'ip' };
  }
  const global = await consume(env.DB, gate.key, calls, gate.limit, window);
  if (global.unavailable) return failOpen('ors', calls, retryAfter);
  return global.allowed ? global : { ...global, refusedBy: 'global' };
}

/** True when GRAPHHOPPER_METERED says the host bills per request (then its budget fails closed). */
export function graphHopperMetered(env: Env): boolean {
  return env.GRAPHHOPPER_METERED?.trim().toLowerCase() === 'true';
}

/**
 * Reserves `calls` GraphHopper requests from the global daily budget
 * (GRAPHHOPPER_DAILY_BUDGET, default 30,000). No per-IP counter of its own:
 * one address's calls are bounded by its loops and route-home shares. One
 * statement; a refusal writes nothing.
 *
 * When D1 cannot be read it **fails open** (FAIL_OPEN_PER_MINUTE per
 * isolate), because the host is fixed-price or not chosen yet and there is
 * nothing to bill; with GRAPHHOPPER_METERED=true it **fails closed** (review M2).
 */
export async function reserveGraphHopperCalls(env: Env, calls: number): Promise<OrsReservation> {
  const window = windowOf('day');
  const key = globalKey('graphhopper', window);
  const budget = graphHopperBudget(env);
  const result = await consume(env.DB, key, calls, budget, window);
  if (result.unavailable) {
    if (!graphHopperMetered(env)) return failOpen('graphhopper', calls, result.retryAfter);
    console.error(
      JSON.stringify({ cause: 'limits_unavailable', budget: 'graphhopper', failOpen: false }),
    );
    return { allowed: false, retryAfter: 60, refusedBy: 'global', unavailable: true };
  }
  return result.allowed ? result : { ...result, refusedBy: 'global' };
}

/** The upstream budget for one router: ORS (global and per IP) or GraphHopper (global). */
export function reserveRouterCalls(
  env: Env,
  router: 'ors' | 'graphhopper',
  calls: number,
  ip: string | undefined,
): Promise<OrsReservation> {
  return router === 'ors' ? reserveOrsCalls(env, calls, ip) : reserveGraphHopperCalls(env, calls);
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
  const subject = `${limitSubjectIp(s.ip)}:${s.installHash ?? ''}:${s.requestId}`;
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

/**
 * Deletes counter rows whose window ended more than a day ago. Run by the
 * daily cron only (src/retention.ts), not on requests: a prune on the request
 * path was one more subrequest on the busiest path.
 */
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

/** The features with a kill switch (one Worker variable each; GET /data has DATA_SERVING in data.ts). */
export type Feature = 'routing' | 'reports' | 'events';

export const KILL_SWITCHES: Record<Feature, keyof Env> = {
  routing: 'ROUTING_SERVING',
  reports: 'REPORTS_SERVING',
  events: 'EVENTS_SERVING',
};

const OFF_VALUES: ReadonlySet<string> = new Set(['off', 'false', '0', 'no']);

/**
 * Whether a feature is switched on. On unless its variable says `off` (or
 * `false`, `0`, `no`; any case): the runbook keeps these on by default. Dog
 * data is the other way round (`DATA_SERVING` must be exactly `on`).
 */
export function featureOn(env: Env, feature: Feature): boolean {
  const raw = env[KILL_SWITCHES[feature]];
  return !(typeof raw === 'string' && OFF_VALUES.has(raw.trim().toLowerCase()));
}

const OFF_MESSAGES: Record<Feature, string> = {
  routing: 'Loops are switched off for now. Try again later.',
  reports: "Walkers' reports are switched off for now.",
  events: 'Usage counters are switched off for now.',
};

/**
 * Route middleware for a kill switch: when the feature is off, answer 503
 * (`Retry-After: 3600`) before the body is read, so no D1 row, upstream
 * call or rate-limit count is spent.
 */
export function killSwitch(feature: Feature): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    if (featureOn(c.env, feature)) return next();
    logLine(`${c.req.method} ${c.req.path}`, { status: 503, off: feature });
    c.header('Retry-After', '3600');
    return apiError(c, 503, { error: 'upstream_busy', message: OFF_MESSAGES[feature] });
  };
}

/**
 * Worst-case D1 rows written per global unit of each capped scope, when every
 * request comes from a fresh address and install hash (so every counter is a
 * new row: 3 rows, plus 1 when the daily cron or a prune deletes it). Measured
 * against the real local D1 in test/spend.test.ts; change both together.
 */
export const WRITES_PER_UNIT = {
  /** IP 4 + install 4 + request id 4 + global 1, and up to 2 free follow-ups at 1 each. */
  loops: 15,
  /** IP 4 + global 1. */
  'route-home': 5,
  /** Reports and events count rows written: their caps are write budgets. */
  reports: 1,
  events: 1,
  /** IP 4 + the upfront global charge 1 + the rows-read top-up 1, per call (PARK_SCORES_MIN_ROWS units). */
  parkScoresPerCall: 6,
  /** IP 4 + global 1, per cache miss sent to postcodes.io. */
  geocode: 5,
  /** IP 4 + global 1, per R2 read. */
  dataR2: 5,
  /** ORS: IP share 4 + global 1, per reservation (at most one per call). */
  ors: 5,
  /** GraphHopper: global 1, per reservation. */
  graphhopper: 1,
} as const;

/**
 * The most D1 rows the limits let each scope write in one UTC day, with the
 * caps in force (`env` may only lower them). The routers' reservations are
 * bounded by the requests that make them: a charged /loops load makes at most
 * 3 (its call and 2 follow-ups), a /route-home call 1.
 */
export function dailyWriteBudget(env: Env = {} as Env): Record<string, number> {
  const cap = (scope: CappedScope) => globalCap(env, scope)!.limit;
  const loads = cap('loops');
  const routeHomes = cap('route-home');
  const reservations = 3 * loads + routeHomes;
  return {
    loops: loads * WRITES_PER_UNIT.loops,
    'route-home': routeHomes * WRITES_PER_UNIT['route-home'],
    ors: Math.min(reservations, orsBudget(env)) * WRITES_PER_UNIT.ors,
    graphhopper: Math.min(reservations, graphHopperBudget(env)) * WRITES_PER_UNIT.graphhopper,
    reports: cap('reports') * WRITES_PER_UNIT.reports,
    events: cap('events') * WRITES_PER_UNIT.events,
    'park-scores':
      Math.floor(cap('park-scores') / PARK_SCORES_MIN_ROWS) * WRITES_PER_UNIT.parkScoresPerCall,
    geocode: cap('geocode') * WRITES_PER_UNIT.geocode,
    'data-r2': cap('data-r2') * WRITES_PER_UNIT.dataR2,
  };
}
