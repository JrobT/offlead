import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  ROWS_PER_STATEMENT,
  batchSql,
  deleteSql,
  describeBatches,
  diffParks,
  keepPark,
  manifestId,
  parseRowLine,
  planBatches,
  rowLine,
  sortParks,
  upsertSql,
} from './parks-d1';
import { FIXTURE_PARKS, workerFixtureSql } from './parks-d1.fixture';
import type { ParkRow } from './parks-sql';

const park = (id: number, over: Partial<ParkRow> = {}): ParkRow => ({
  parkId: `osm:w${id}`,
  lat: 50 + id / 1000,
  lng: -1,
  name: `P${id}`,
  ...over,
});

/** The parks table as migration 0004 creates it, in SQLite. */
function db() {
  const d = new DatabaseSync(':memory:');
  const migration = readFileSync(
    new URL('../../apps/worker/migrations/0004_parks.sql', import.meta.url),
    'utf8',
  );
  d.exec(migration);
  return d;
}

const all = (d: DatabaseSync) =>
  d.prepare('SELECT park_id, lat, lng, name FROM parks ORDER BY park_id').all();

describe('keepPark', () => {
  it('keeps named OSM park-like areas only, by default', () => {
    expect(keepPark({ park_id: 'osm:w1', kind: 'park', name: 'A' }, 'reportable')).toBe(true);
    expect(keepPark({ park_id: 'osm:r2', kind: 'nature_reserve', name: 'B' }, 'reportable')).toBe(
      true,
    );
    expect(keepPark({ park_id: 'osm:w1', kind: 'park', name: '  ' }, 'reportable')).toBe(false);
    expect(keepPark({ park_id: 'osm:w1', kind: 'park' }, 'reportable')).toBe(false);
    expect(keepPark({ park_id: 'osm:w1', kind: 'grass', name: 'A' }, 'reportable')).toBe(false);
    expect(keepPark({ park_id: 'osm:w1', kind: 'wood', name: 'A' }, 'reportable')).toBe(false);
    expect(
      keepPark({ park_id: 'os:ABC', kind: 'public_park_or_garden', name: 'A' }, 'reportable'),
    ).toBe(false);
    expect(keepPark(null, 'reportable')).toBe(false);
  });

  it('keeps named public gardens, so a garden label does not 404', () => {
    expect(
      keepPark({ park_id: 'osm:w9', kind: 'garden', name: 'Fenton Gardens' }, 'reportable'),
    ).toBe(true);
    expect(keepPark({ park_id: 'osm:w9', kind: 'garden' }, 'reportable')).toBe(false);
  });

  it('keeps everything with --filter all (parkRowFor still checks the id and geometry)', () => {
    expect(keepPark({ park_id: 'osm:w1', kind: 'grass' }, 'all')).toBe(true);
    expect(keepPark(null, 'all')).toBe(true);
  });
});

describe('upsertSql', () => {
  it('loads parks into the real schema, and a repeat changes nothing', () => {
    const d = db();
    const rows = [park(1), park(2, { name: "Queen's Park" }), park(3, { name: null })];
    d.exec(upsertSql(rows));
    const first = all(d);
    expect(first).toHaveLength(3);
    expect(first[1]).toMatchObject({ park_id: 'osm:w2', name: "Queen's Park" });
    expect(first[2]).toMatchObject({ name: null });
    const changes = d.prepare(upsertSql(rows).replace(/;$/, '')).run().changes;
    expect(changes).toBe(0);
    expect(all(d)).toEqual(first);
  });

  it('updates a moved or renamed park in place', () => {
    const d = db();
    d.exec(upsertSql([park(1), park(2)]));
    const res = d
      .prepare(upsertSql([park(1, { lat: 51 }), park(2, { name: null })]).slice(0, -1))
      .run();
    expect(res.changes).toBe(2);
    expect(all(d)).toEqual([
      { park_id: 'osm:w1', lat: 51, lng: -1, name: 'P1' },
      { park_id: 'osm:w2', lat: 50.002, lng: -1, name: null },
    ]);
  });

  it('refuses an empty or oversized statement', () => {
    expect(() => upsertSql([])).toThrow();
    const many = Array.from({ length: ROWS_PER_STATEMENT + 1 }, (_, i) => park(i));
    expect(() => upsertSql(many)).toThrow();
    expect(() => deleteSql([])).toThrow();
  });

  it('keeps names that look like SQL as data', () => {
    const d = db();
    d.exec(upsertSql([park(1, { name: "x'); DROP TABLE parks; --" })]));
    expect(all(d)[0]).toMatchObject({ name: "x'); DROP TABLE parks; --" });
  });
});

describe('batches', () => {
  it('splits sorted upserts then deletes into batch files of one statement a line', () => {
    const upserts = Array.from({ length: 250 }, (_, i) => park(1000 - i));
    const batches = planBatches(upserts, ['osm:w5', 'osm:w4'], 120);
    expect(batches.map((b) => b.kind)).toEqual(['upsert', 'upsert', 'upsert', 'delete']);
    const first = batches[0]!;
    expect(first.kind === 'upsert' && first.rows[0]!.parkId).toBe('osm:w1000');
    const sql = batchSql(first);
    expect(sql.trim().split('\n')).toHaveLength(2); // 120 rows: 100 + 20
    const last = batches[3]!;
    expect(last.kind === 'delete' && last.ids).toEqual(['osm:w4', 'osm:w5']);
  });

  it('applies a full load and then a diff to the same table as a fresh load of the new build', () => {
    const v1 = Array.from({ length: 30 }, (_, i) => park(i + 1));
    const v2 = [
      ...v1.slice(0, 20).map((p, i) => (i % 7 === 0 ? { ...p, name: `${p.name}!` } : p)),
      park(500),
      park(501, { name: null }),
    ];
    const loaded = db();
    for (const b of planBatches(v1, [], 8)) loaded.exec(batchSql(b));
    const diff = diffParks(v1, v2);
    expect(diff).toMatchObject({ added: 2, changed: 3, unchanged: 17 });
    expect(diff.deletes).toHaveLength(10);
    for (const b of planBatches(diff.upserts, diff.deletes, 8)) loaded.exec(batchSql(b));

    const fresh = db();
    for (const b of planBatches(v2, [], 8)) fresh.exec(batchSql(b));
    expect(all(loaded)).toEqual(all(fresh));
  });

  it('describes batches with stable hashes and ids', () => {
    const batches = planBatches([park(2), park(1)], ['osm:w9'], 1);
    const a = describeBatches(batches);
    const b = describeBatches(planBatches([park(1), park(2)], ['osm:w9'], 1));
    expect(a.map((x) => x.entry)).toEqual(b.map((x) => x.entry));
    expect(a.map((x) => x.entry.file)).toEqual([
      'batch-0001.sql',
      'batch-0002.sql',
      'batch-0003.sql',
    ]);
    expect(a[0]!.entry).toMatchObject({ rows: 1, firstId: 'osm:w1', lastId: 'osm:w1' });
    const entries = a.map((x) => x.entry);
    expect(manifestId('s', null, entries)).toBe(manifestId('s', null, entries));
    expect(manifestId('s', null, entries)).not.toBe(
      manifestId('s', { manifestId: 'x', snapshotSha256: 'b', rows: 1 }, entries),
    );
  });
});

describe('snapshot lines', () => {
  it('round-trip, including quotes, tabs and missing names', () => {
    for (const r of [park(1), park(2, { name: 'a\t"b"\\' }), park(3, { name: null })]) {
      expect(parseRowLine(rowLine(r))).toEqual(r);
    }
    expect(parseRowLine('')).toBeNull();
    expect(() => parseRowLine('{"a":1}')).toThrow();
  });

  it('sort by id in code-unit order', () => {
    const ids = sortParks([park(10), park(9), park(100)]).map((p) => p.parkId);
    expect(ids).toEqual(['osm:w10', 'osm:w100', 'osm:w9']);
  });
});

describe('the Worker fixture', () => {
  it('is what this library emits (regenerate it as parks-d1.fixture.ts says)', () => {
    const fixture = readFileSync(
      new URL('../../apps/worker/test/fixtures/parks-load.sql', import.meta.url),
      'utf8',
    );
    expect(fixture).toBe(workerFixtureSql());
    expect(FIXTURE_PARKS.every((p) => p.parkId.startsWith('osm:w99'))).toBe(true);
  });
});
