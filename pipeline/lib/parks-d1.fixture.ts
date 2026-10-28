// Synthetic parks (made-up ids, names and positions) whose upsert and delete
// SQL is the Worker's fixture apps/worker/test/fixtures/parks-load.sql. The
// Worker test measures the D1 rows written by each line against the local D1;
// parks-d1.test.ts checks the fixture still matches what this library emits.
//
// Regenerate after changing the SQL:
//   pnpm --filter @offlead/pipeline exec tsx -e "import('./lib/parks-d1.fixture.ts').then(m => process.stdout.write(m.workerFixtureSql()))" > apps/worker/test/fixtures/parks-load.sql
import { deleteSql, upsertSql } from './parks-d1';
import type { ParkRow } from './parks-sql';

export const FIXTURE_PARKS: ParkRow[] = Array.from({ length: 10 }, (_, i) => ({
  parkId: `osm:w99000000${i}`,
  lat: 50 + i / 100,
  lng: -3 - i / 100,
  name: i % 3 === 0 ? null : `Test Park ${i}`,
}));

/** Line by line: what each one should write is in apps/worker/test/parks-load.test.ts. */
export function workerFixtureSql(): string {
  const changed = FIXTURE_PARKS.slice(0, 5).map((p, i) =>
    i === 0 ? { ...p, lat: p.lat + 0.001 } : i < 3 ? { ...p, name: `Renamed ${i}` } : p,
  );
  return (
    [
      upsertSql(FIXTURE_PARKS), // 10 new parks
      upsertSql(FIXTURE_PARKS), // the same again: nothing changes
      upsertSql(changed), // 1 moved, 2 renamed, 2 unchanged
      deleteSql([FIXTURE_PARKS[8]!.parkId, FIXTURE_PARKS[9]!.parkId, 'osm:w990000099']), // 2 + 1 missing
    ].join('\n') + '\n'
  );
}
