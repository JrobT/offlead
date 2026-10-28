// The parks loader's SQL (pipeline/lib/parks-d1.ts) against the real local D1:
// what each statement costs in rows written, which is what the loader budgets
// against D1's free 100k a day (docs/evidence/PARKS/README.md). The fixture is
// synthetic parks, emitted by pipeline/lib/parks-d1.fixture.ts.
import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import loadSql from './fixtures/parks-load.sql?raw';
import { rows } from './helpers';

/** The loader charges every batch row this many writes (D1_WRITES_PER_ROW in the pipeline). */
const CHARGED_PER_ROW = 2;

const [insertNew, repeat, changed, remove] = loadSql.split('\n').filter((l) => l.trim());

async function written(sql: string | undefined) {
  const { meta } = await env.DB.prepare(sql!).run();
  return meta.rows_written;
}

const synthetic = () =>
  rows<{ park_id: string; lat: number; name: string | null }>(
    "SELECT park_id, lat, name FROM parks WHERE park_id LIKE 'osm:w99000000%' ORDER BY park_id",
  );

describe('parks loader SQL on D1', () => {
  it('costs at most the charged writes per row, and nothing to repeat', async () => {
    // 10 new parks: the row and its primary-key index each (0007 dropped parks_position).
    expect(await written(insertNew)).toBe(10 * CHARGED_PER_ROW);
    expect(await synthetic()).toHaveLength(10);

    // The same batch again (a resumed or repeated run): no row is touched.
    expect(await written(repeat)).toBe(0);

    // 1 moved, 2 renamed, 2 unchanged: only the 3 changed rows write (1 each since 0007).
    const changedWrites = await written(changed);
    expect(changedWrites).toBe(3);
    expect(changedWrites).toBeLessThanOrEqual(5 * CHARGED_PER_ROW);
    const after = await synthetic();
    expect(after.filter((p) => p.name?.startsWith('Renamed'))).toHaveLength(2);
    expect(after[0]!.lat).toBeCloseTo(50.001, 6);

    // A delete of 2 parks plus 1 that doesn't exist.
    expect(await written(remove)).toBeLessThanOrEqual(3 * CHARGED_PER_ROW);
    expect(await synthetic()).toHaveLength(8);
  });

  it('leaves the reports lookup working on loaded parks', async () => {
    await written(insertNew);
    const found = await rows('SELECT lat, lng FROM parks WHERE park_id = ?1', 'osm:w990000001');
    expect(found).toHaveLength(1);
  });
});
