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
 * (REPORTS_RETENTION_DAYS, default 90). A report is park, answer and day,
 * with nothing about who sent it (decision 67). The running totals in
 * `park_scores` are aggregates and stay.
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

/** Daily usage tallies (events_daily) are kept this many months, then deleted (decision 52). */
export const COUNTER_RETENTION_MONTHS = 13;

/**
 * The first UTC day whose tallies are kept: COUNTER_RETENTION_MONTHS before
 * today, as SQLite counts months (`date(today, '-13 months')`).
 */
export const COUNTER_CUTOFF_SQL = `date(?1, '-${COUNTER_RETENTION_MONTHS} months')`;

/**
 * Deletes the daily usage tallies older than COUNTER_RETENTION_MONTHS
 * (decision 52). They are plain counts per day, event and bucket, with no
 * identifier (decision 67); 13 months allow a year-on-year comparison.
 * Returns the number of rows deleted.
 */
export async function purgeOldCounters(env: Env, now = Date.now()): Promise<number> {
  if (!env.DB) return 0;
  const result = await env.DB.prepare(`DELETE FROM events_daily WHERE day < ${COUNTER_CUTOFF_SQL}`)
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
 * of the daily caps, then delete what is past its retention, table by table:
 *
 * - `offlead_reports`: reports older than REPORTS_RETENTION_DAYS (90);
 * - `events_daily`: usage tallies older than 13 months (decision 52);
 * - `limit_counters`: counters a day after their window ended (request ids
 *   after 10 minutes, daily caps and a park's report count the next day).
 *
 * `park_scores` (each park's running totals) and `parks` (the pipeline's
 * park list) hold no record of any person and are kept. Logs counts only
 * (-1 for a step that failed). Each step runs even if another failed; the
 * first failure is then rethrown, so the cron run shows as failed.
 */
export async function runDailyCleanup(env: Env, now = Date.now()): Promise<void> {
  await logCapUsage(env, now);
  const [reports, counters] = await Promise.allSettled([
    purgeOldReports(env, now),
    purgeOldCounters(env, now),
  ]);
  const countersPruned = await pruneExpired(env.DB);
  const count = (r: PromiseSettledResult<number>) => (r.status === 'fulfilled' ? r.value : -1);
  console.log(
    JSON.stringify({
      route: 'cron daily-cleanup',
      reportsDeleted: count(reports),
      tallyRowsDeleted: count(counters),
      countersPruned,
    }),
  );
  const failed = [reports, counters].find((r) => r.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
}
