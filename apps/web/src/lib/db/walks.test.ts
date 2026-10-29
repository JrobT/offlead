import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { afterEach, describe, expect, it } from 'vitest';
import { OffleadDB } from './schema';
import { finishedWalk, finishedWalks } from './walks';

const walk = (id: string, startedAt: number, recording?: true): Walk => ({
  id,
  startedAt,
  endedAt: recording ? 0 : startedAt + 60_000,
  durationSec: 60,
  movingSec: 60,
  distanceM: 100,
  stepsEst: 140,
  goal: { kind: 'time', minutes: 20 },
  track: [],
  greenShare: 0,
  parksPassed: [],
  newParks: [],
  schemaVersion: SCHEMA_VERSION,
  syncState: 'local',
  ...(recording ? { recording } : {}),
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
