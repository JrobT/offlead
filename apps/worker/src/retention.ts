import type { Env } from './env';
import { CAP_ALERT_SHARE, capUsage, pruneExpired, utcDay, wholeSetting } from './limits';

export const DEFAULT_RETENTION_DAYS = 90;
const DAY_MS = 86_400_000;

/**
 * Deleted rows stay restorable by the account owner through D1 Time Travel
 * (point-in-time recovery) for this many days on the Free plan, and it cannot
 * be turned off (review S3). Every "deleted by the cron" claim means "and gone
 * from D1's backups this many days later" (docs/audits/privacy.md).
 */
export const D1_TIME_TRAVEL_DAYS = 7;

/** REPORTS_RETENTION_DAYS when it is a whole number of at least 1, else 90 (a typo is logged, S7). */
export function retentionDays(env: Env): number {
  const days = wholeSetting('REPORTS_RETENTION_DAYS', env.REPORTS_RETENTION_DAYS);
  return days !== undefined && days >= 1 ? days : DEFAULT_RETENTION_DAYS;
}

/**
 * Deletes off-lead reports older than the retention period
 * (REPORTS_RETENTION_DAYS, default 90). The running totals in `park_scores`
 * are aggregates with nothing personal in them and stay.
 * Returns the number of reports deleted.
 */
export async function purgeOldReports(env: Env, now = Date.now()): Promise<number> {
  if (!env.DB) return 0;
  const cutoff = now - retentionDays(env) * DAY_MS;
  const result = await env.DB.prepare('DELETE FROM offlead_reports WHERE created_at < ?1')
    .bind(cutoff)
    .run();
  return result.meta.changes ?? 0;
}

/**
 * Deletes the duplicate-report guards of every UTC day before today (PRIV-02).
 * They hold HMACs of the install hash and IP, and are needed only while their
 * day is open; afterwards nothing in the live database links a report to
 * anyone. D1 Time Travel keeps the deleted rows restorable for
 * D1_TIME_TRAVEL_DAYS more (S3).
 * Returns the number of guard rows deleted.
 */
export async function purgeReportGuards(env: Env, now = Date.now()): Promise<number> {
  if (!env.DB) return 0;
  const result = await env.DB.prepare('DELETE FROM report_guards WHERE day < ?1')
    .bind(utcDay(now))
    .run();
  return result.meta.changes ?? 0;
}

/**
 * Deletes the distinct-install buckets of every UTC day before today
 * (PRIV-11). They exist only to count a day's distinct installs while the day
 * is open; `events_daily.installs_buckets` already holds the result.
 * Returns the number of rows deleted.
 */
export async function purgeEventsSeen(env: Env, now = Date.now()): Promise<number> {
  if (!env.DB) return 0;
  const result = await env.DB.prepare('DELETE FROM events_seen WHERE day < ?1')
    .bind(utcDay(now))
    .run();
  return result.meta.changes ?? 0;
}

/**
 * Logs yesterday's use of every global daily cap (the last full UTC day), as
 * a share of the cap, and one `cap_over_half` line for each cap at
 * CAP_ALERT_SHARE or more (review M1): a sign that real use is catching up
 * with a cap, or that someone is spending it. Aggregates only. Never throws.
 */
export async function logCapUsage(env: Env, now = Date.now()): Promise<void> {
  try {
    const usage = await capUsage(env, now);
    if (usage.length === 0) return;
    const share = (u: { used: number; cap: number }) =>
      u.cap > 0 ? Math.round((u.used / u.cap) * 1000) / 1000 : 0;
    const overHalf = usage.filter((u) => u.cap > 0 && u.used >= CAP_ALERT_SHARE * u.cap);
    console.log(
      JSON.stringify({
        route: 'cron cap-usage',
        day: utcDay(now - DAY_MS),
        used: Object.fromEntries(usage.map((u) => [u.scope, share(u)])),
        overHalf: overHalf.map((u) => u.scope),
      }),
    );
    for (const u of overHalf) {
      console.error(
        JSON.stringify({ cause: 'cap_over_half', scope: u.scope, used: u.used, cap: u.cap }),
      );
    }
  } catch (err) {
    console.error(
      JSON.stringify({ route: 'cron cap-usage', error: err instanceof Error ? err.name : '?' }),
    );
  }
}

/**
 * The daily cron (`[triggers] crons` in wrangler.toml): log yesterday's use
 * of the daily caps, then purge old reports, earlier days' report guards and
 * install buckets, and expired limit counters. Logs counts only (-1 for a
 * step that failed). Each step runs even if another failed; the first
 * failure is then rethrown, so the cron run shows as failed.
 */
export async function runDailyCleanup(env: Env, now = Date.now()): Promise<void> {
  await logCapUsage(env, now);
  const [reports, guards, seen] = await Promise.allSettled([
    purgeOldReports(env, now),
    purgeReportGuards(env, now),
    purgeEventsSeen(env, now),
  ]);
  const countersPruned = await pruneExpired(env.DB);
  const count = (r: PromiseSettledResult<number>) => (r.status === 'fulfilled' ? r.value : -1);
  console.log(
    JSON.stringify({
      route: 'cron daily-cleanup',
      reportsDeleted: count(reports),
      guardsDeleted: count(guards),
      eventsSeenDeleted: count(seen),
      countersPruned,
    }),
  );
  const failed = [reports, guards, seen].find((r) => r.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
}
