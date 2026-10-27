import { describe, expect, it } from 'vitest';
import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from 'cloudflare:test';
import { env as workerEnv } from 'cloudflare:workers';
import worker from '../src/index';
import {
  DEFAULT_RETENTION_DAYS,
  purgeOldReports,
  retentionDays,
  runDailyCleanup,
} from '../src/retention';
import { PARK, rows, testEnv, useHarness } from './helpers';

const h = useHarness();
const DAY = 86_400_000;
const NOW = Date.parse('2026-10-27T12:00:00Z');

/** A report row `ageDays` old (00:00 UTC of that day). */
async function insertReport(parkId: string, ageDays: number, n: number) {
  const dayStart = Date.parse('2026-10-27T00:00:00Z') - ageDays * DAY;
  await workerEnv.DB.prepare(
    `INSERT INTO offlead_reports (park_id, answer, created_at, install_hmac, ip_hmac, day)
     VALUES (?1, 'yes', ?2, ?3, ?4, ?5)`,
  )
    .bind(
      parkId,
      dayStart,
      `${n}`.padStart(64, '0'),
      `${n}`.padStart(32, '0'),
      new Date(dayStart).toISOString().slice(0, 10),
    )
    .run();
}

describe('report retention', () => {
  it('defaults to 90 days and can be set', () => {
    expect(DEFAULT_RETENTION_DAYS).toBe(90);
    expect(retentionDays(testEnv())).toBe(90);
    expect(retentionDays(testEnv({ REPORTS_RETENTION_DAYS: '30' }))).toBe(30);
    expect(retentionDays(testEnv({ REPORTS_RETENTION_DAYS: '0' }))).toBe(90);
    expect(retentionDays(testEnv({ REPORTS_RETENTION_DAYS: 'x' }))).toBe(90);
  });

  it('deletes reports older than the period and keeps newer ones and the totals', async () => {
    await insertReport(PARK, 10, 1);
    await insertReport(PARK, 89, 2);
    await insertReport(PARK, 91, 3);
    await insertReport(PARK, 400, 4);
    await workerEnv.DB.prepare(
      'INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at) VALUES (?, 4, 0, 0, 0)',
    )
      .bind(PARK)
      .run();
    expect(await purgeOldReports(testEnv(), NOW)).toBe(2);
    expect(await rows('SELECT id FROM offlead_reports')).toHaveLength(2);
    // The aggregate stays: it has nothing personal in it.
    expect(await rows('SELECT "yes" FROM park_scores')).toEqual([{ yes: 4 }]);
  });

  it('honours REPORTS_RETENTION_DAYS', async () => {
    await insertReport(PARK, 10, 1);
    await insertReport(PARK, 40, 2);
    expect(await purgeOldReports(testEnv({ REPORTS_RETENTION_DAYS: '30' }), NOW)).toBe(1);
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(1);
  });

  it('does nothing without a database', async () => {
    expect(await purgeOldReports(testEnv({ DB: undefined }), NOW)).toBe(0);
  });

  it('is run by the daily cleanup, which also prunes expired limit counters, and logs counts only', async () => {
    await insertReport(PARK, 200, 1);
    const now = Math.floor(Date.now() / 1000);
    await workerEnv.DB.prepare('INSERT INTO limit_counters VALUES (?, 1, ?)')
      .bind('old', now - 10)
      .run();
    await runDailyCleanup(testEnv());
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    const line = JSON.parse(h.logs.find((l) => l.includes('cron'))!);
    expect(line).toEqual({ route: 'cron daily-cleanup', reportsDeleted: 1 });
  });

  it('is wired to the Worker scheduled handler (reports from 200 days ago go, yesterday stays)', async () => {
    await insertReport(PARK, 200, 1);
    await insertReport(PARK, 1, 2);
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController({ cron: '23 3 * * *' }), testEnv(), ctx);
    await waitOnExecutionContext(ctx);
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(1);
  });

  it('serves HTTP through the default export too', async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request('https://worker.test/health'), testEnv(), ctx);
    await waitOnExecutionContext(ctx);
    expect(await res.json()).toEqual({ ok: true });
  });
});
