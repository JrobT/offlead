import { SCHEMA_VERSION, type TrackPoint, type Walk } from '@offlead/core';
import { Dexie } from 'dexie';
import { describe, expect, it } from 'vitest';
import { OffleadDB, RECORDING_KEY } from './schema';
import { readWalk } from './walks';

const fix = (t: number): TrackPoint => ({ lat: 51.46, lng: -0.14 + t / 1e7, t, accuracy: 5 });

const walk = (id: string, startedAt: number, extra: Partial<Walk> = {}): Walk => ({
  id,
  startedAt,
  endedAt: startedAt + 60_000,
  durationSec: 2400,
  movingSec: 2300,
  distanceM: 2900,
  stepsEst: 4100,
  goal: { kind: 'time', minutes: 40 },
  track: [],
  greenShare: 0.78,
  parksPassed: [],
  newParks: [],
  schemaVersion: SCHEMA_VERSION,
  syncState: 'local',
  ...extra,
});

/** The rows as IndexedDB holds them, below Dexie's hooks. */
function rawRows(name: string, store: string): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const all = open.result.transaction(store).objectStore(store).getAll();
      all.onsuccess = () => {
        open.result.close();
        resolve(all.result as Record<string, unknown>[]);
      };
      all.onerror = () => reject(all.error);
    };
  });
}

describe('OffleadDB', () => {
  it('writes and reads a walk', async () => {
    const db = new OffleadDB('test-walks');
    const w = walk('0192c0de-0000-7000-8000-000000000001', 1);
    await db.walks.put(w);
    expect((await db.walks.get(w.id))?.distanceM).toBe(2900);
    db.close();
  });

  it('indexes drafts by `recording`, stored as 1 and read back as true (decision 58)', async () => {
    const name = `schema-index-${Math.random()}`;
    const db = new OffleadDB(name);
    const draft = walk('draft', 2, { recording: true, endedAt: 0 });
    await db.walks.bulkPut([walk('done', 1), draft]);
    // The caller's object is not changed by the write.
    expect(draft.recording).toBe(true);
    expect(await db.walks.where('recording').equals(RECORDING_KEY).primaryKeys()).toEqual([
      'draft',
    ]);
    // Every way of reading sees `true`.
    expect((await db.walks.get('draft'))!.recording).toBe(true);
    expect((await db.walks.toArray()).map((w) => w.recording)).toEqual([undefined, true]);
    expect((await db.walks.where('startedAt').above(1).first())!.recording).toBe(true);
    expect((await db.walks.bulkGet(['draft']))[0]!.recording).toBe(true);
    // Finishing removes it from the index.
    const finished = (await db.walks.get('draft'))!;
    delete finished.recording;
    await db.walks.put(finished);
    expect(await db.walks.where('recording').equals(RECORDING_KEY).count()).toBe(0);
    db.close();
    expect((await rawRows(name, 'walks')).map((r) => r.recording)).toEqual([undefined, undefined]);
  });

  it('upgrades a version 1 database: drafts indexed, their tracks moved to chunks', async () => {
    const name = `schema-upgrade-${Math.random()}`;
    const v1 = new Dexie(name);
    v1.version(1).stores({
      walks: '&id, startedAt, loopId',
      loops: '&id, createdAt',
      favourites: '&loopId, savedAt',
      parksSeen: '&parkId, firstSeenAt',
      settings: '&key',
    });
    const track = [fix(1_000), fix(2_000), fix(3_000)];
    await v1
      .table('walks')
      .bulkPut([
        walk('done', 1, { track }),
        walk('draft', 2, { recording: true, endedAt: 0, track, pauses: [{ from: 1, to: 2 }] }),
      ]);
    v1.close();

    const db = new OffleadDB(name);
    expect(await db.walks.where('recording').equals(RECORDING_KEY).primaryKeys()).toEqual([
      'draft',
    ]);
    const row = (await db.walks.get('draft'))!;
    expect(row.track).toEqual([]);
    expect(row.pauses).toEqual([{ from: 1, to: 2 }]);
    expect(await db.walkChunks.where('walkId').equals('draft').count()).toBe(1);
    expect((await readWalk(db, 'draft'))!.track).toEqual(track);
    // A finished walk is left as it was.
    expect((await db.walks.get('done'))!.track).toEqual(track);
    expect(await db.walkChunks.where('walkId').equals('done').count()).toBe(0);
    db.close();
  });

  // Version 3 (T36, "My places"): one new table. A phone that already has walks must keep them.
  it('upgrades a version 2 database to 3: every walk, chunk, loop and setting kept, an empty places table added', async () => {
    const name = `schema-upgrade-v3-${Math.random()}`;
    const v2 = new Dexie(name);
    v2.version(1).stores({
      walks: '&id, startedAt, loopId',
      loops: '&id, createdAt',
      favourites: '&loopId, savedAt',
      parksSeen: '&parkId, firstSeenAt',
      settings: '&key',
    });
    v2.version(2).stores({
      walks: '&id, startedAt, loopId, recording',
      walkChunks: '++seq, walkId',
    });
    const track = [fix(1_000), fix(2_000), fix(3_000)];
    await v2.table('walks').bulkPut([
      walk('done-1', 1, { track }),
      walk('done-2', 2, { track: [] }),
      // A draft as version 2 stores it: `recording` as 1, its fixes in a chunk.
      { ...walk('draft', 3, { endedAt: 0, track: [] }), recording: RECORDING_KEY },
    ]);
    await v2.table('walkChunks').add({ walkId: 'draft', fixes: track });
    await v2.table('loops').put({ id: 'loop-1', createdAt: 5 });
    await v2.table('favourites').put({ loopId: 'loop-1', savedAt: 6 });
    await v2.table('parksSeen').put({ parkId: 'park-1', firstSeenAt: 7, visits: 1 });
    await v2.table('settings').put({ key: 'app', units: 'mi', theme: 'dark' });
    v2.close();

    const db = new OffleadDB(name);
    expect(db.verno).toBe(3);
    // Everything that was there is still there, unchanged.
    expect((await db.walks.toArray()).map((w) => w.id).sort()).toEqual([
      'done-1',
      'done-2',
      'draft',
    ]);
    expect((await db.walks.get('done-1'))!.track).toEqual(track);
    expect((await db.walks.get('draft'))!.recording).toBe(true);
    expect(await db.walks.where('recording').equals(RECORDING_KEY).primaryKeys()).toEqual([
      'draft',
    ]);
    expect((await readWalk(db, 'draft'))!.track).toEqual(track);
    expect(await db.walkChunks.count()).toBe(1);
    expect((await db.loops.get('loop-1'))!.id).toBe('loop-1');
    expect((await db.favourites.get('loop-1'))!.savedAt).toBe(6);
    expect((await db.parksSeen.get('park-1'))!.visits).toBe(1);
    expect((await db.settings.get('app'))!.units).toBe('mi');
    // The new table is there, empty, and works.
    expect(await db.places.count()).toBe(0);
    await db.places.put({ id: 'p1', lat: 51.46, lng: -0.14, label: 'Gate sticks', createdAt: 9 });
    expect((await db.places.orderBy('createdAt').toArray()).map((p) => p.label)).toEqual([
      'Gate sticks',
    ]);
    expect(db.tables.map((t) => t.name).sort()).toEqual([
      'favourites',
      'loops',
      'parksSeen',
      'places',
      'settings',
      'walkChunks',
      'walks',
    ]);
    db.close();
    // Nothing in the old tables changed on disk.
    expect((await rawRows(name, 'walks')).map((r) => r.id).sort()).toEqual([
      'done-1',
      'done-2',
      'draft',
    ]);
  });

  it('opens a fresh database at version 3 with a places table', async () => {
    const db = new OffleadDB(`schema-fresh-${Math.random()}`);
    expect(db.verno).toBe(3);
    expect(await db.places.count()).toBe(0);
    db.close();
  });
});
