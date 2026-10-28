import type { Env } from './env';
import { pruneExpired, utcDay } from './limits';

export const DEFAULT_RETENTION_DAYS = 90;
const DAY_MS = 86_400_000;

export function retentionDays(env: Env): number {
  const parsed = Number.parseInt(env.REPORTS_RETENTION_DAYS ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_RETENTION_DAYS;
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
 * day is open; afterwards nothing links a report to anyone.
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
 * The daily cron (`[triggers] crons` in wrangler.toml): purge old reports,
 * earlier days' report guards and install buckets, and expired limit
 * counters. Logs counts only (-1 for a step that failed). Each step runs
 * even if another failed; the first failure is then rethrown, so the cron
 * run shows as failed.
 */
export async function runDailyCleanup(env: Env, now = Date.now()): Promise<void> {
  const [reports, guards, seen] = await Promise.allSettled([
    purgeOldReports(env, now),
    purgeReportGuards(env, now),
    purgeEventsSeen(env, now),
  ]);
  await pruneExpired(env.DB);
  const count = (r: PromiseSettledResult<number>) => (r.status === 'fulfilled' ? r.value : -1);
  console.log(
    JSON.stringify({
      route: 'cron daily-cleanup',
      reportsDeleted: count(reports),
      guardsDeleted: count(guards),
      eventsSeenDeleted: count(seen),
    }),
  );
  const failed = [reports, guards, seen].find((r) => r.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
}
