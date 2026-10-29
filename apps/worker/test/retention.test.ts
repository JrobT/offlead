import { describe, expect, it, vi } from 'vitest';
import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from 'cloudflare:test';
import { env as workerEnv } from 'cloudflare:workers';
import worker from '../src/index';
import {
  COUNTER_RETENTION_MONTHS,
  DEFAULT_RETENTION_DAYS,
  purgeOldCounters,
  purgeOldReports,
  retentionDays,
  runDailyCleanup,
} from '../src/retention';
import { PARK, postJson, rows, testEnv, useHarness } from './helpers';

const h = useHarness();
const DAY = 86_400_000;
const NOW = Date.parse('2026-10-27T12:00:00Z');

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A report row `ageDays` old (00:00 UTC of that day). */
async function insertReport(parkId: string, ageDays: number) {
  const dayStart = Date.parse('2026-10-27T00:00:00Z') - ageDays * DAY;
  await workerEnv.DB.prepare(
    `INSERT INTO offlead_reports (park_id, answer, created_at, day) VALUES (?1, 'yes', ?2, ?3)`,
  )
    .bind(parkId, dayStart, dayOf(dayStart))
    .run();
}

/** A daily tally row for the UTC day `day` (YYYY-MM-DD). */
const tally = (day: string, event = 'app_open') =>
  workerEnv.DB.prepare(
    "INSERT INTO events_daily (day, event, dim, count, value_sum) VALUES (?1, ?2, '', 3, 0)",
  ).bind(day, event);

describe('report retention', () => {
  it('defaults to 90 days and can be set', () => {
    expect(DEFAULT_RETENTION_DAYS).toBe(90);
    expect(retentionDays(testEnv())).toBe(90);
    expect(retentionDays(testEnv({ REPORTS_RETENTION_DAYS: '30' }))).toBe(30);
    expect(retentionDays(testEnv({ REPORTS_RETENTION_DAYS: '0' }))).toBe(90);
    expect(retentionDays(testEnv({ REPORTS_RETENTION_DAYS: 'x' }))).toBe(90);
    // A typo keeps the default rather than a prefix (S7): "1,5" is not 1 day.
    expect(retentionDays(testEnv({ REPORTS_RETENTION_DAYS: '1,5' }))).toBe(90);
    expect(retentionDays(testEnv({ REPORTS_RETENTION_DAYS: '7d' }))).toBe(90);
    expect(h.logs.join('\n')).toContain(
      '"cause":"bad_cap_setting","name":"REPORTS_RETENTION_DAYS"',
    );
  });

  it('deletes reports older than the period and keeps newer ones and the totals', async () => {
    await insertReport(PARK, 10);
    await insertReport(PARK, 89);
    await insertReport(PARK, 91);
    await insertReport(PARK, 400);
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
    await insertReport(PARK, 10);
    await insertReport(PARK, 40);
    expect(await purgeOldReports(testEnv({ REPORTS_RETENTION_DAYS: '30' }), NOW)).toBe(1);
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(1);
  });

  it('does nothing without a database', async () => {
    expect(await purgeOldReports(testEnv({ DB: undefined }), NOW)).toBe(0);
  });

  it('is run by the daily cleanup, which also prunes expired limit counters, and logs counts only', async () => {
    await insertReport(PARK, 200);
    const now = Math.floor(Date.now() / 1000);
    await workerEnv.DB.prepare('INSERT INTO limit_counters VALUES (?, 1, ?)')
      .bind('old', now - 10)
      .run();
    await runDailyCleanup(testEnv());
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    const line = JSON.parse(h.logs.find((l) => l.includes('cron daily-cleanup'))!);
    expect(line).toEqual({
      route: 'cron daily-cleanup',
      reportsDeleted: 1,
      tallyRowsDeleted: 0,
      countersPruned: 1,
    });
  });

  it('keeps the daily usage tallies 13 months, then deletes them (decision 52)', async () => {
    expect(COUNTER_RETENTION_MONTHS).toBe(13);
    // NOW is 2026-10-27: the first day kept is 2025-09-27.
    await workerEnv.DB.batch([
      tally('2026-10-27'),
      tally('2025-09-28'),
      tally('2025-09-27'),
      tally('2025-09-26'),
      tally('2024-01-01', 'walk_started'),
    ]);
    expect(await purgeOldCounters(testEnv(), NOW)).toBe(2);
    expect(await rows('SELECT day FROM events_daily ORDER BY day')).toEqual([
      { day: '2025-09-27' },
      { day: '2025-09-28' },
      { day: '2026-10-27' },
    ]);
    expect(await purgeOldCounters(testEnv({ DB: undefined }), NOW)).toBe(0);
  });

  it('runs the tally purge from the daily cleanup, with the count in its log line', async () => {
    await workerEnv.DB.batch([tally('2024-01-01'), tally(dayOf(Date.now()))]);
    await runDailyCleanup(testEnv());
    expect(await rows('SELECT * FROM events_daily')).toHaveLength(1);
    const line = JSON.parse(h.logs.find((l) => l.includes('cron daily-cleanup'))!);
    expect(line).toMatchObject({ tallyRowsDeleted: 1 });
  });

  it('a report the next day is accepted: nothing about the sender is kept between days', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T23:00:00Z'));
    const send = () => postJson('/reports', { parkId: PARK, answer: 'yes' }, testEnv());
    expect((await send()).status).toBe(201);
    vi.setSystemTime(new Date('2026-10-28T03:23:00Z'));
    await runDailyCleanup(testEnv());
    expect((await send()).status).toBe(201);
    expect(await rows('SELECT day FROM offlead_reports ORDER BY day')).toEqual([
      { day: '2026-10-27' },
      { day: '2026-10-28' },
    ]);
  });

  it('runs every step even when one fails, then fails the run', async () => {
    const db = workerEnv.DB;
    const failing = {
      prepare: (sql: string) => {
        if (sql.includes('offlead_reports')) throw new TypeError('reports down');
        return db.prepare(sql);
      },
    } as unknown as D1Database;
    await tally('2024-01-01').run();
    await expect(runDailyCleanup(testEnv({ DB: failing }), NOW)).rejects.toThrow('reports down');
    expect(await rows('SELECT * FROM events_daily')).toHaveLength(0);
    const line = JSON.parse(h.logs.find((l) => l.includes('cron daily-cleanup'))!);
    expect(line).toMatchObject({ reportsDeleted: -1, tallyRowsDeleted: 1 });
  });

  it('logs the expired counters it pruned, or -1 when the prune failed (N10)', async () => {
    const now = Math.floor(Date.now() / 1000);
    await workerEnv.DB.prepare('INSERT INTO limit_counters VALUES (?, 1, ?)')
      .bind('old', now - 10)
      .run();
    await runDailyCleanup(testEnv());
    expect(JSON.parse(h.logs.find((l) => l.includes('cron daily-cleanup'))!)).toMatchObject({
      countersPruned: 1,
    });
    const db = workerEnv.DB;
    const failing = {
      prepare: (sql: string) => {
        if (sql.includes('DELETE FROM limit_counters')) throw new TypeError('prune down');
        return db.prepare(sql);
      },
    } as unknown as D1Database;
    h.logs.length = 0;
    await runDailyCleanup(testEnv({ DB: failing }));
    expect(JSON.parse(h.logs.find((l) => l.includes('cron daily-cleanup'))!)).toMatchObject({
      countersPruned: -1,
    });
  });

  it('logs yesterday’s use of every global cap, and flags each one at 50% or more (review M1)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T03:23:00Z'));
    const yesterday = Math.floor(Date.parse('2026-10-27T12:00:00Z') / 86_400_000);
    const today = yesterday + 1;
    const counter = (key: string, count: number) =>
      workerEnv.DB.prepare('INSERT INTO limit_counters VALUES (?, ?, ?)').bind(
        key,
        count,
        (today + 2) * 86_400,
      );
    await workerEnv.DB.batch([
      counter(`loops:${yesterday}`, 18_000), // 60% of 30,000
      counter(`events:${yesterday}`, 100),
      counter(`ors:${yesterday}`, 1_799),
      counter(`loops:${today}`, 29_000), // today: not a full day yet, not reported
    ]);
    await runDailyCleanup(testEnv());
    const line = JSON.parse(h.logs.find((l) => l.includes('cron cap-usage'))!);
    expect(line).toMatchObject({
      day: '2026-10-27',
      used: { loops: 0.6, events: 0.014, ors: 0.999, reports: 0 },
      overHalf: ['loops', 'ors'],
    });
    const alerts = h.logs.filter((l) => l.includes('cap_over_half'));
    expect(alerts.map((l) => JSON.parse(l).scope)).toEqual(['loops', 'ors']);
    // Aggregates only: no counter keys.
    expect(h.logs.join('\n')).not.toMatch(/-req:|reports-park:/);
  });

  it('is wired to the Worker scheduled handler (reports from 200 days ago go, yesterday stays)', async () => {
    await insertReport(PARK, 200);
    await insertReport(PARK, 1);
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
