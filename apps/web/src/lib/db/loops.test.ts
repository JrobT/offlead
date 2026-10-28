import { afterEach, describe, expect, it } from 'vitest';
import { LOOP_RETENTION_MS, purgeStaleLoops } from './loops';
import { OffleadDB } from './schema';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 0, 15, 12);
let n = 0;
let db: OffleadDB;

const loop = (id: string, createdAt: number) => ({ id, createdAt }) as never;

afterEach(() => db.close());

function open() {
  db = new OffleadDB(`test-loops-purge-${n++}`);
  return db;
}

describe('purgeStaleLoops', () => {
  it('keeps loops up to 7 days old and purges older ones', async () => {
    open();
    await db.loops.bulkPut([
      loop('fresh', NOW - DAY),
      loop('edge', NOW - LOOP_RETENTION_MS),
      loop('stale', NOW - LOOP_RETENTION_MS - 1),
    ]);
    expect(await purgeStaleLoops(db, NOW)).toBe(1);
    expect((await db.loops.toArray()).map((l) => l.id).sort()).toEqual(['edge', 'fresh']);
  });

  it('keeps old loops that a walk, a draft or a favourite points to', async () => {
    open();
    const old = NOW - 40 * DAY;
    await db.loops.bulkPut([
      loop('walked', old),
      loop('drafted', old),
      loop('saved', old),
      loop('nobody', old),
    ]);
    await db.walks.bulkPut([
      { id: 'w1', loopId: 'walked' },
      { id: 'w2', loopId: 'drafted', recording: true },
    ] as never);
    await db.favourites.put({ loopId: 'saved', savedAt: old });
    expect(await purgeStaleLoops(db, NOW)).toBe(1);
    expect((await db.loops.toArray()).map((l) => l.id).sort()).toEqual([
      'drafted',
      'saved',
      'walked',
    ]);
  });

  it('is a no-op on an empty database and when run twice', async () => {
    open();
    expect(await purgeStaleLoops(db, NOW)).toBe(0);
    await db.loops.put(loop('stale', NOW - 9 * DAY));
    expect(await purgeStaleLoops(db, NOW)).toBe(1);
    expect(await purgeStaleLoops(db, NOW)).toBe(0);
  });
});
