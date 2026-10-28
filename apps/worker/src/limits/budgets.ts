import type { Env } from '../env';
import { hmacHex } from '../hmac';
import {
  GRACE_SECONDS,
  consume,
  consumeStatement,
  counterRows,
  gateFull,
  globalKey,
  limitSubjectIp,
  logUnavailable,
  readCounter,
  windowOf,
  type ConsumeResult,
  type Gate,
  type WindowInfo,
  type WindowKind,
} from './counters';

/** The persistent limits (SPEC F14), in D1. The per-minute binding limit lives in `ratelimit.ts`. */
export const LIMITS = {
  /** POST /loops per install hash per hour (F14). */
  loopsPerHourInstall: 30,
  /**
   * POST /reports per day per install hash (F14). Per address, the reports
   * share (IP_DAILY_SHARE of `reportsDailyWrites`) comes to the same 20.
   */
  reportsPerDay: 20,
  /** Events accepted per day per install hash (F14). */
  eventsPerDayInstall: 200,
  /** ORS calls per UTC day, all callers: the key allows 2,000, this leaves a margin. */
  orsDailyBudget: 1800,
  /** ORS calls per UTC day from one IP: a share of the budget, so one address cannot drain it. */
  orsDailyIpShare: 100,
  /**
   * GraphHopper calls per UTC day, all callers. The host is not chosen yet:
   * on a fixed-price server this only spreads load, on a metered one it is
   * what caps the bill (31 x 30k = 930k requests a month at most). It has no
   * per-address counter: one address's calls are bounded by its loops and
   * route-home shares (about 10% of this budget, test/spend.test.ts).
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
  /** R2 reads per UTC day from one IP: IP_DAILY_SHARE of that budget. */
  dataR2DailyIpShare: 150,
  /**
   * Global daily caps (all callers, per UTC day) on the work that writes D1.
   * Sized together so that, even when an attacker with fresh addresses and
   * install hashes hits every cap on the same day, the rows written stay
   * under D1's free 100k a day (`dailyWriteBudget`, checked in
   * test/spend.test.ts). Hitting a cap turns that endpoint away until 00:00
   * UTC; the others keep working. One address may use IP_DAILY_SHARE of each.
   *
   * Loops, the way home and events count the D1 rows they really write
   * (review M1): a returning walker's load costs about 10 rows, a fresh
   * attacker's up to LOOPS_WORST_ROWS, so 30,000 rows serve about 2,700 real
   * loads (a few hundred walkers) and 1,700 attacker loads. Each call needs
   * room for its worst case before it runs, and is charged what it wrote.
   */
  loopsDailyRows: 30_000,
  routeHomeDailyRows: 3_000,
  /**
   * Reports are charged their worst case up front (REPORT_WRITES): 7,600 rows
   * is 400 reports. Events are charged the rows they write; telemetry is the
   * first thing a busy day stops (T31 S-3), so it has the smallest budget.
   */
  reportsDailyWrites: 7_600,
  eventsDailyWrites: 7_000,
  /**
   * In D1 rows read by the park-scores query; each call counts at least
   * PARK_SCORES_MIN_ROWS, so 1.2M rows is 3,000 calls: one per loop load, as
   * many as the loops cap serves (S4).
   */
  parkScoresDailyRows: 1_200_000,
  /** Cache misses sent to postcodes.io. */
  geocodeDailyBudget: 600,
} as const;

/**
 * The share of every global daily cap one address (an IPv4 address, or an
 * IPv6 /64) may use in a UTC day (review M1). Without it one address, or an
 * install-hash rotator, could spend a cap and lock everyone out until
 * midnight; now it takes 20. Install hashes are chosen by the client, so only
 * the address binds an attacker.
 */
export const IP_DAILY_SHARE = 0.05;

/**
 * Worst-case D1 rows one POST /reports writes: IP share 4, install 4, global
 * 1, the day's guard 2 (+1 when the cron deletes it), the report 3 (+1 purge),
 * and a park's first totals row 3 (its position index included).
 */
export const REPORT_WRITES = 19;
/** Worst-case D1 rows of one POST /events call's counters: IP share 4, install 4, global 1. */
export const EVENTS_WRITES_PER_CALL = 9;
/** Worst-case D1 rows per event: events_seen 1 (+1 when the cron deletes it, PRIV-11), a new events_daily row 2, the installs update 1. */
export const EVENTS_WRITES_PER_EVENT = 5;
/**
 * Every park-scores call counts at least this many rows read against the
 * daily row budget. A loop-sized box reads about 220 (reports.test.ts), so
 * this is mostly a cap on calls, sized by the writes a call can cost (S4).
 */
export const PARK_SCORES_MIN_ROWS = 400;
/** One router reservation (its global counter): charged to loops and route-home for each call. */
export const ROUTER_RESERVATION_ROWS = 1;
/** A request id's row (3 written, 1 when the cron deletes it). */
export const REQUEST_ID_ROWS = 4;
/** A loops follow-up: its claim on the request id 1, its router reservation 1, its charge 1. */
export const LOOPS_FOLLOW_UP_ROWS = 3;
/**
 * Worst-case D1 rows of one POST /loops load from a fresh address and
 * install: IP share 4, install 4, global 1, its router reservation 1, its
 * request id 4, and two follow-ups at 3. Its share counts this per load: 20.
 */
export const LOOPS_WORST_ROWS =
  4 + 4 + 1 + ROUTER_RESERVATION_ROWS + REQUEST_ID_ROWS + 2 * LOOPS_FOLLOW_UP_ROWS;
/** Worst-case D1 rows of one POST /route-home call: IP share 4, global 1, its router reservation 1. */
export const ROUTE_HOME_WORST_ROWS = 4 + 1 + ROUTER_RESERVATION_ROWS;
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

/** The scopes that carry a global daily cap and a per-address share, read by `consumeSubjects`. */
export const CAPPED_SCOPES = [
  'loops',
  'route-home',
  'reports',
  'events',
  'park-scores',
  'geocode',
  'data-r2',
] as const;
export type CappedScope = (typeof CAPPED_SCOPES)[number];

export interface GlobalCap {
  /** The cap for today, in the scope's units (rows written, rows read, lookups or R2 reads). */
  limit: number;
  /**
   * The units one call with `amount` (events in a batch) needs room for: its
   * worst case. The gate checks it, and the address's share counts it.
   */
  units: (amount: number) => number;
  /**
   * `limits`: `consumeSubjects` charges `units` to the global counter up
   * front. `caller`: the caller charges what the call really cost once it is
   * known (rows written, rows read; GET /data charges its R2 reads itself),
   * with `chargeGlobal` or `recordCharged`.
   */
  chargedBy: 'limits' | 'caller';
}

export function globalCap(env: Env, scope: CappedScope): GlobalCap {
  const cap = (
    limit: number,
    units: (amount: number) => number,
    chargedBy: GlobalCap['chargedBy'],
  ) => ({
    limit,
    units,
    chargedBy,
  });
  switch (scope) {
    case 'loops':
      return cap(
        capSetting('LOOPS_DAILY_ROWS', env, LIMITS.loopsDailyRows),
        () => LOOPS_WORST_ROWS,
        'caller',
      );
    case 'route-home':
      return cap(
        capSetting('ROUTE_HOME_DAILY_ROWS', env, LIMITS.routeHomeDailyRows),
        () => ROUTE_HOME_WORST_ROWS,
        'caller',
      );
    case 'reports':
      return cap(
        capSetting('REPORTS_DAILY_WRITES', env, LIMITS.reportsDailyWrites),
        () => REPORT_WRITES,
        'limits',
      );
    case 'events':
      return cap(
        capSetting('EVENTS_DAILY_WRITES', env, LIMITS.eventsDailyWrites),
        (n) => EVENTS_WRITES_PER_CALL + n * EVENTS_WRITES_PER_EVENT,
        'caller',
      );
    case 'park-scores':
      return cap(
        capSetting('PARK_SCORES_DAILY_ROWS', env, LIMITS.parkScoresDailyRows),
        () => PARK_SCORES_MIN_ROWS,
        'caller',
      );
    case 'geocode':
      return cap(
        capSetting('GEOCODE_DAILY_BUDGET', env, LIMITS.geocodeDailyBudget),
        (n) => n,
        'limits',
      );
    case 'data-r2':
      return cap(dataR2Budget(env), (n) => n, 'caller');
  }
}

/**
 * How much of a scope's global cap one address may use today, in the cap's
 * units: IP_DAILY_SHARE of it, and never less than one request (so a cap
 * lowered to a few calls still lets each address make one; a GET /data
 * request may read R2 twice, the object's size and the range). GET /data's
 * share can also be lowered with DATA_R2_DAILY_IP_SHARE.
 */
export function ipShare(env: Env, scope: CappedScope): number {
  const cap = globalCap(env, scope);
  const oneRequest = scope === 'data-r2' ? 2 : cap.units(1);
  const share = Math.max(oneRequest, Math.floor(IP_DAILY_SHARE * cap.limit));
  return scope === 'data-r2' ? Math.min(share, dataR2IpShare(env)) : share;
}

export interface SubjectsResult extends ConsumeResult {
  /** Which limit refused, when one did. */
  refusedBy?: 'ip' | 'install' | 'global';
  /**
   * D1 rows the per-subject counters wrote (with their later delete). A scope
   * charged by its caller adds its own rows and charges the sum.
   */
  rows: number;
}

/**
 * Per-address, per-install and global counters for one scope (e.g. `reports`).
 * Subjects are stored only as HMAC(LIMITS_SECRET, scope + window + subject):
 * no address or install hash is kept, and the hash changes with every window.
 *
 * Two D1 round trips, cheapest refusal first, so a refused request writes as
 * little as possible:
 * 1. the address's daily share of the global cap (`ipShare`, in the cap's
 *    units: review M1), in one statement with a check that the global cap
 *    has room for the call's worst case. Either refusal writes nothing, and
 *    the install counter is not touched (rotating install hashes from one
 *    address costs no rows);
 * 2. the install counter (optional: its own limit and window), batched with
 *    the global counter when this function charges it (`chargedBy: limits`).
 *    A request the install counter turns away still costs its share and the
 *    global counter.
 *
 * So the rows any scope can write in a day are bounded by its global cap
 * (`dailyWriteBudget`), and one address can use IP_DAILY_SHARE of it.
 * Counters fail open on a D1 error. Without LIMITS_SECRET the per-subject
 * counters are skipped (open) and an error logged; the global cap still
 * applies.
 */
export async function consumeSubjects(
  env: Env,
  scope: CappedScope,
  subjects: { ip: string | undefined; installHash?: string | undefined },
  install: { limit: number; window: WindowKind } | undefined,
  amount = 1,
): Promise<SubjectsResult> {
  const db = env.DB;
  const day = windowOf('day');
  const cap = globalCap(env, scope);
  const gate: Gate = { key: globalKey(scope, day), units: cap.units(amount), limit: cap.limit };
  let rows = 0;
  const refuse = (refusedBy: SubjectsResult['refusedBy'], w: WindowInfo): SubjectsResult => ({
    allowed: false,
    retryAfter: Math.max(1, w.endsAt - Math.floor(Date.now() / 1000)),
    refusedBy,
    rows,
  });
  if (gate.units > gate.limit) return refuse('global', day);

  const secret = env.LIMITS_SECRET;
  // 1. The address's daily share, gated on the global cap.
  if (secret) {
    const subject = limitSubjectIp(subjects.ip);
    const shareKey = `${scope}-share:${day.id}:${await hmacHex(secret, `${scope}-share:${day.id}:${subject}`, 32)}`;
    const share = await consume(db, shareKey, gate.units, ipShare(env, scope), day, false, gate);
    if (!share.allowed) {
      return (await gateFull(db, gate)) ? refuse('global', day) : refuse('ip', day);
    }
    rows += share.rows ?? 0;
  } else {
    console.error(JSON.stringify({ cause: 'missing_limits_secret' }));
    const used = await readCounter(db, gate.key);
    if (used !== null && used + gate.units > gate.limit) return refuse('global', day);
  }

  // 2. The install counter, and the global counter when it is charged here, in one round trip.
  const installWindow = windowOf(install?.window ?? 'day');
  const installKey =
    secret && install && subjects.installHash
      ? `${scope}-install:${installWindow.id}:${await hmacHex(secret, `${scope}:${installWindow.id}:${subjects.installHash}`, 32)}`
      : null;
  const charges: { name: 'global' | 'install'; key: string; units: number; limit: number }[] = [];
  if (cap.chargedBy === 'limits') charges.push({ name: 'global', ...gate });
  if (installKey && install) {
    if (amount > install.limit) {
      await settleRefused(env, scope, rows);
      return refuse('install', installWindow);
    }
    charges.push({ name: 'install', key: installKey, units: amount, limit: install.limit });
  }
  if (!db || charges.length === 0) return { allowed: true, retryAfter: 0, rows };
  try {
    const results = await db.batch(
      charges.map((ch) =>
        consumeStatement(
          db,
          ch.key,
          ch.units,
          ch.limit,
          ch.name === 'global' ? day : installWindow,
        ),
      ),
    );
    charges.forEach((ch, i) => {
      if (ch.name === 'install' && results[i]) rows += counterRows(results[i], ch.units);
    });
    const refused = charges.find((_, i) => (results[i]?.results.length ?? 0) === 0);
    if (refused) {
      await settleRefused(env, scope, rows);
      return refuse(refused.name, refused.name === 'global' ? day : installWindow);
    }
  } catch (err) {
    logUnavailable(err);
  }
  return { allowed: true, retryAfter: 0, rows };
}

/** The caps that count D1 rows written and are charged by their caller (review M1). */
const CHARGED_IN_ROWS: ReadonlySet<CappedScope> = new Set(['loops', 'route-home', 'events']);

/** A call refused after its share was charged still wrote that row: charge it (and the global's own). */
async function settleRefused(env: Env, scope: CappedScope, rows: number): Promise<void> {
  if (CHARGED_IN_ROWS.has(scope) && rows > 0) await chargeGlobal(env, scope, rows + 1);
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

export function orsIpShare(env: Env): number {
  return capSetting('ORS_DAILY_IP_SHARE', env, LIMITS.orsDailyIpShare);
}

export function graphHopperBudget(env: Env): number {
  return capSetting('GRAPHHOPPER_DAILY_BUDGET', env, LIMITS.graphHopperDailyBudget);
}

export function dataR2Budget(env: Env): number {
  return capSetting('DATA_R2_DAILY_BUDGET', env, LIMITS.dataR2DailyBudget);
}

export function dataR2IpShare(env: Env): number {
  return capSetting('DATA_R2_DAILY_IP_SHARE', env, LIMITS.dataR2DailyIpShare);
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
 * against its cap, for the daily cron's log. One read of at most 9 rows.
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
 * counted in rows written, when every request comes from a fresh address
 * (so every counter is a new row: 3 rows, plus 1 when the daily cron deletes
 * it). Loops, the way home, reports and events count rows written: their caps
 * are their write budgets, router reservations included. Measured against the
 * real local D1 in test/spend.test.ts; change both together.
 */
export const WRITES_PER_UNIT = {
  /** IP share 4 + global 1, charged once after the query, per call (PARK_SCORES_MIN_ROWS units). */
  parkScoresPerCall: 5,
  /** IP share 4 + global 1, per cache miss sent to postcodes.io. */
  geocode: 5,
  /** IP share 4 + global 1, per R2 read. */
  dataR2: 5,
  /** ORS: IP share 4 + global 1, per reservation (each reserves at least one call). */
  ors: 5,
} as const;

/**
 * The most D1 rows the limits let each scope write in one UTC day, with the
 * caps in force (`env` may only lower them). GraphHopper reservations are
 * inside the loops and route-home caps (charged per call); ORS reservations
 * are bounded by the ORS budget, since each reserves at least one call.
 */
export function dailyWriteBudget(env: Env = {} as Env): Record<string, number> {
  const cap = (scope: CappedScope) => globalCap(env, scope).limit;
  return {
    loops: cap('loops'),
    'route-home': cap('route-home'),
    ors: orsBudget(env) * WRITES_PER_UNIT.ors,
    reports: cap('reports'),
    events: cap('events'),
    'park-scores':
      Math.floor(cap('park-scores') / PARK_SCORES_MIN_ROWS) * WRITES_PER_UNIT.parkScoresPerCall,
    geocode: cap('geocode') * WRITES_PER_UNIT.geocode,
    'data-r2': cap('data-r2') * WRITES_PER_UNIT.dataR2,
  };
}
