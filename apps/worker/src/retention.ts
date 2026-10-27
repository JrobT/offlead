import type { Env } from './env';
import { pruneExpired } from './limits';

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
 * The daily cron (`[triggers] crons` in wrangler.toml): purge old reports and
 * expired limit counters. Logs counts only.
 */
export async function runDailyCleanup(env: Env, now = Date.now()): Promise<void> {
  const reports = await purgeOldReports(env, now);
  await pruneExpired(env.DB);
  console.log(JSON.stringify({ route: 'cron daily-cleanup', reportsDeleted: reports }));
}
