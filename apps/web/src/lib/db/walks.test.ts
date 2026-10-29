import { SCHEMA_VERSION, type TrackPoint, type Walk } from '@offlead/core';
import { afterEach, describe, expect, it } from 'vitest';
import { meterDb } from './dbMeter';
import { OffleadDB } from './schema';
import {
  appendToDraft,
  deleteWalk,
  draftWalks,
  finishedWalk,
  finishedWalks,
  putCompacted,
  readWalk,
} from './walks';

const fix = (t: number): TrackPoint => ({ lat: 51.46, lng: -0.14 + t / 1e7, t, accuracy: 5 });
const fixes = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => fix(from + i * 1_000));

const walk = (id: string, startedAt: number, recording?: true, track: TrackPoint[] = []): Walk => ({
  id,
  startedAt,
  endedAt: recording ? 0 : startedAt + 60_000,
  durationSec: 60,
  movingSec: 60,
  distanceM: 100,
  stepsEst: 140,
  goal: { kind: 'time', minutes: 20 },
  track,
  greenShare: 0,
  parksPassed: [],
  newParks: [],
  schemaVersion: SCHEMA_VERSION,
  syncState: 'local',
  ...(recording ? { recording, pauses: [] } : {}),
});

let db: OffleadDB;
afterEach(async () => {
  await db.delete();
});

describe('finishedWalks', () => {
  it('lists finished walks newest first and skips drafts', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    await db.walks.bulkPut([walk('a', 1), walk('b', 3), walk('draft', 2, true)]);
    expect((await finishedWalks(db)).map((w) => w.id)).toEqual(['b', 'a']);
  });

  it('never reads a draft, and returns whole tracks (S11)', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    const meter = meterDb(db);
    await db.walks.bulkPut([
      walk('a', 1, undefined, fixes(1, 50)),
      walk('b', 3, undefined, fixes(3, 50)),
      walk('draft', 2, true),
    ]);
    await db.walkChunks.add({ walkId: 'draft', fixes: fixes(2, 500) });
    meter.reset();
    const walks = await finishedWalks(db);
    expect(walks.map((w) => w.track.length)).toEqual([50, 50]);
    expect(meter.table('walks')).toMatchObject({ valuesRead: 2, cursors: 0 });
    expect(meter.table('walkChunks').valuesRead).toBe(0);
  });
});

describe('drafts (S10, S11)', () => {
  it('finds drafts by the index, without reading a finished walk', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    const meter = meterDb(db);
    await db.walks.bulkPut([
      walk('done', 1, undefined, fixes(1, 3_000)),
      walk('old', 2, true),
      walk('new', 5, true),
    ]);
    meter.reset();
    expect((await draftWalks(db)).map((w) => w.id)).toEqual(['new', 'old']);
    expect(meter.table('walks')).toMatchObject({ valuesRead: 2, cursors: 0 });
  });

  it('reads a draft whole from its row and its chunks, in time order, once per time', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    // A draft written before schema v2 keeps its track in the row: both shapes are read.
    await db.walks.put(walk('d', 1, true, fixes(1_000, 3)));
    await db.walkChunks.bulkAdd([
      { walkId: 'd', fixes: fixes(6_000, 2) },
      { walkId: 'd', fixes: fixes(3_000, 4) },
      { walkId: 'other', fixes: fixes(1_000, 9) },
    ]);
    const track = (await readWalk(db, 'd'))!.track;
    expect(track.map((p) => p.t)).toEqual([1_000, 2_000, 3_000, 4_000, 5_000, 6_000, 7_000]);
    expect(await readWalk(db, 'missing')).toBeUndefined();
  });

  it('a save appends only the new fixes, and writes the row only when the pauses change', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    const meter = meterDb(db);
    const draft = walk('d', 1, true);
    await db.walks.put(draft);
    meter.reset();
    const all = fixes(1_000, 20);
    expect(
      await appendToDraft(db, draft, { fixes: all.slice(0, 10), track: all, pauses: [] }),
    ).toBe('saved');
    expect(meter.table('walks').rowsWritten).toBe(0);
    expect(meter.table('walkChunks').rowsWritten).toBe(1);
    await appendToDraft(db, draft, {
      fixes: all.slice(10),
      track: all,
      pauses: [{ from: 50, to: 50 }],
    });
    expect(meter.table('walks').rowsWritten).toBe(1);
    expect((await readWalk(db, 'd'))!).toMatchObject({
      track: all,
      pauses: [{ from: 50, to: 50 }],
    });
  });

  it('writes a draft that has gone again whole, and leaves a finished one alone', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    const draft = walk('d', 1, true);
    const all = fixes(1_000, 5);
    expect(await appendToDraft(db, draft, { fixes: all.slice(3), track: all, pauses: [] })).toBe(
      'recreated',
    );
    expect((await readWalk(db, 'd'))!).toMatchObject({ recording: true, track: all });
    await db.walks.put(walk('f', 1));
    expect(
      await appendToDraft(db, { ...draft, id: 'f' }, { fixes: all, track: all, pauses: [] }),
    ).toBe('finished');
    expect((await db.walks.get('f'))!.recording).toBeUndefined();
    expect(await db.walkChunks.where('walkId').equals('f').count()).toBe(0);
  });

  it('deleting a walk takes its chunks with it', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    await db.walks.put(walk('d', 1, true));
    await db.walkChunks.bulkAdd([
      { walkId: 'd', fixes: fixes(1, 2) },
      { walkId: 'keep', fixes: fixes(1, 2) },
    ]);
    await deleteWalk(db, 'd');
    expect(await db.walks.count()).toBe(0);
    expect((await db.walkChunks.toArray()).map((c) => c.walkId)).toEqual(['keep']);
  });

  it('compacting writes one row with the whole track and drops the chunks', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    await db.walks.put(walk('d', 1, true));
    await db.walkChunks.add({ walkId: 'd', fixes: fixes(1, 4) });
    const finished = (await readWalk(db, 'd'))!;
    delete finished.recording;
    await db.transaction('rw', db.walks, db.walkChunks, () => putCompacted(db, finished));
    expect(await db.walkChunks.count()).toBe(0);
    expect((await db.walks.get('d'))!.track).toHaveLength(4);
  });
});

describe('finishedWalk', () => {
  it('returns one finished walk with its track, and nothing for a draft or a missing id', async () => {
    db = new OffleadDB(`walks-${Math.random()}`);
    const track = [{ lat: 51.46, lng: -0.147, t: 5, accuracy: 4 }];
    await db.walks.bulkPut([{ ...walk('a', 1), track }, walk('draft', 2, true)]);
    expect((await finishedWalk('a', db))?.track).toEqual(track);
    expect(await finishedWalk('draft', db)).toBeUndefined();
    expect(await finishedWalk('nope', db)).toBeUndefined();
  });
});
