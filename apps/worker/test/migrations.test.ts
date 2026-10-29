// Migration 0007 (review S5, S6): drops the unused parks_position index and
// backfills park_scores positions that 0006 left NULL. Migration 0008
// (decision 67) drops everything derived from an install hash or an IP. The
// test harness has already applied every migration; each is run again here on
// rows set up the way production has them.
import { describe, expect, it } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import migration from '../migrations/0007_drop_parks_position.sql?raw';
import migration0008 from '../migrations/0008_no_personal_data.sql?raw';
import { PARK, PARK2, rows, useHarness } from './helpers';

useHarness();
const db = () => workerEnv.DB;

/** A migration's statements, without its comments. */
const statementsOf = (sql: string) =>
  sql
    .split('\n')
    .filter((line) => !line.startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
const statements = statementsOf(migration);

const indexes = async (table: string) =>
  (
    await rows<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL ORDER BY name",
      table,
    )
  ).map((r) => r.name);

describe('migration 0007', () => {
  it('has dropped parks_position, and keeps the park_scores position index', async () => {
    expect(await indexes('parks')).toEqual([]);
    expect(await indexes('park_scores')).toEqual(['park_scores_position']);
  });

  it('backfills only the positions 0006 left empty, for parks that are loaded, and can run again', async () => {
    const insert = (parkId: string, lat: number | null, lng: number | null) =>
      db()
        .prepare(
          'INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at, lat, lng) VALUES (?, 1, 0, 0, 0, ?, ?)',
        )
        .bind(parkId, lat, lng);
    await db().batch([
      insert(PARK, null, null), // loaded park, no position: backfilled
      insert(PARK2, 1, 2), // already placed: left alone
      insert('osm:w999999999', null, null), // not loaded yet: stays NULL
    ]);
    for (let run = 0; run < 2; run++) {
      for (const sql of statements) await db().prepare(sql).run();
    }
    const [park] = await rows<{ lat: number; lng: number }>(
      'SELECT lat, lng FROM parks WHERE park_id = ?',
      PARK,
    );
    expect(await rows('SELECT park_id, lat, lng FROM park_scores ORDER BY park_id')).toEqual([
      { park_id: PARK, lat: park!.lat, lng: park!.lng },
      { park_id: PARK2, lat: 1, lng: 2 },
      { park_id: 'osm:w999999999', lat: null, lng: null },
    ]);
  });

  it('makes a park 2 rows written, not 3 (the row and its primary key), new or replaced', async () => {
    const { meta } = await db()
      .prepare('INSERT INTO parks (park_id, lat, lng, name) VALUES (?, 51.5, -0.1, ?)')
      .bind('osm:w123456789', 'Test Park')
      .run();
    expect(meta.rows_written).toBe(2);
    // The loader's INSERT OR REPLACE rewrites a park that is already there (review M2).
    const replaced = await db()
      .prepare('INSERT OR REPLACE INTO parks (park_id, lat, lng, name) VALUES (?, 51.5, -0.1, ?)')
      .bind('osm:w123456789', 'Test Park')
      .run();
    expect(replaced.meta.rows_written).toBe(2);
  });
});

/** Our tables, without D1's and SQLite's own. */
const tables = async () =>
  (
    await rows<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB 'd1_*' ORDER BY name",
    )
  ).map((r) => r.name);
const columns = async (table: string) =>
  (await rows<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)).map(
    (r) => r.name,
  );

describe('migration 0008 (decision 67: no personal data)', () => {
  it('has dropped report_guards, events_seen and events_daily.installs_buckets', async () => {
    expect(await tables()).toEqual([
      'events_daily',
      'limit_counters',
      'offlead_reports',
      'park_scores',
      'parks',
    ]);
    expect(await columns('events_daily')).toEqual(['day', 'event', 'dim', 'count', 'value_sum']);
    expect(await columns('offlead_reports')).toEqual([
      'id',
      'park_id',
      'answer',
      'created_at',
      'day',
    ]);
  });

  it('on a database as production has it, leaves nothing derived from an install hash or an IP', async () => {
    // The pre-0008 schema (0002, 0005), and rows like the old Worker wrote.
    await db().batch([
      db().prepare(
        `CREATE TABLE report_guards (day TEXT NOT NULL, park_id TEXT NOT NULL,
           install_hmac TEXT NOT NULL, ip_hmac TEXT NOT NULL,
           PRIMARY KEY (day, park_id, install_hmac)) WITHOUT ROWID`,
      ),
      db().prepare(
        `CREATE TABLE events_seen (day TEXT NOT NULL, event TEXT NOT NULL,
           dim TEXT NOT NULL DEFAULT '', bucket INTEGER NOT NULL,
           PRIMARY KEY (day, event, dim, bucket)) WITHOUT ROWID`,
      ),
      db().prepare(
        'ALTER TABLE events_daily ADD COLUMN installs_buckets INTEGER NOT NULL DEFAULT 0',
      ),
    ]);
    const hmac = 'f'.repeat(32);
    const key = (k: string) =>
      db()
        .prepare('INSERT INTO limit_counters (key, count, expires_at) VALUES (?, 1, 9000000000)')
        .bind(k);
    await db().batch([
      db()
        .prepare('INSERT INTO report_guards VALUES (?, ?, ?, ?)')
        .bind('2026-10-29', PARK, hmac + hmac, hmac),
      db().prepare("INSERT INTO events_seen VALUES ('2026-10-29', 'app_open', '', 7)"),
      db().prepare(
        `INSERT INTO events_daily (day, event, dim, count, value_sum, installs_buckets)
         VALUES ('2026-10-29', 'app_open', '', 4, 0, 3)`,
      ),
      key('loops:20390'),
      key('reports:20390'),
      key('data-r2:20390'),
      key('ors:20390'),
      key(`loops-share:20390:${hmac}`),
      key(`loops-install:489360:${hmac}`),
      key(`reports-install:20390:${hmac}`),
      key(`ors-ip:20390:${hmac}`),
      key(`data-r2-share:20390:${hmac}`),
      key(`loops-req:${hmac}`),
      // Written by the new Worker between its deploy and this migration: kept.
      key(`reports-park:20390:${PARK}`),
    ]);

    for (const sql of statementsOf(migration0008)) await db().prepare(sql).run();

    expect(await tables()).not.toContain('report_guards');
    expect(await tables()).not.toContain('events_seen');
    expect(await columns('events_daily')).not.toContain('installs_buckets');
    // The tallies themselves stay: plain counts.
    expect(await rows('SELECT day, event, dim, count FROM events_daily')).toEqual([
      { day: '2026-10-29', event: 'app_open', dim: '', count: 4 },
    ]);
    // Only the global daily counters and the per-park caps stay, so the day's caps carry on.
    expect(
      (await rows<{ key: string }>('SELECT key FROM limit_counters ORDER BY key')).map(
        (r) => r.key,
      ),
    ).toEqual([
      'data-r2:20390',
      'loops:20390',
      'ors:20390',
      `reports-park:20390:${PARK}`,
      'reports:20390',
    ]);
  });
});
