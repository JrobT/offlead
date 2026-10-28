// Migration 0007 (review S5, S6): drops the unused parks_position index and
// backfills park_scores positions that 0006 left NULL. The test harness has
// already applied every migration; the backfill is run again here on rows
// set up the way production has them (0006 ran before the parks load).
import { describe, expect, it } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import migration from '../migrations/0007_drop_parks_position.sql?raw';
import { PARK, PARK2, rows, useHarness } from './helpers';

useHarness();
const db = () => workerEnv.DB;

/** The migration's statements, without its comments. */
const statements = migration
  .split('\n')
  .filter((line) => !line.startsWith('--'))
  .join('\n')
  .split(';')
  .map((sql) => sql.trim())
  .filter(Boolean);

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
