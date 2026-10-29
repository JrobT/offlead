import { DEFAULT_PACE, summariseWalk } from '@offlead/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OffleadDB } from '../../lib/db/schema';
import { finishWalk, measuresFromLoop } from './finishWalk';
import { endOf, fixtureDraft, fixtureLoop } from './fixtures';

let db: OffleadDB;
let n = 0;
beforeEach(async () => {
  db = new OffleadDB(`test-finish-${n++}`);
  await db.loops.put(fixtureLoop);
});
afterEach(async () => {
  db.close();
  await db.delete();
});

describe('finishWalk', () => {
  it('turns a draft into a finished walk matching the core summary', async () => {
    const draft = fixtureDraft('w1');
    await db.walks.put(draft);
    const walk = await finishWalk('w1', endOf(draft), db);
    const expected = summariseWalk({
      track: draft.track,
      startedAt: draft.startedAt,
      endedAt: endOf(draft),
      pace: DEFAULT_PACE,
    });
    expect(walk.recording).toBeUndefined();
    expect(walk.endedAt).toBe(endOf(draft));
    expect(walk.distanceM).toBe(expected.distanceM);
    expect(walk.durationSec).toBe(expected.durationSec);
    expect(walk.stepsEst).toBe(expected.stepsEst);
    // The GPS faults in the raw track are filtered out: about the loop's own length.
    expect(walk.distanceM).toBeGreaterThan(2500);
    expect(walk.distanceM).toBeLessThan(3100);
    expect(await db.walks.get('w1')).toEqual(walk);
  });

  it('reads a draft from its chunks and stores the finished walk as one row (S10)', async () => {
    const draft = fixtureDraft('w1');
    const half = Math.floor(draft.track.length / 2);
    await db.walks.put({ ...draft, track: draft.track.slice(0, 10) });
    await db.walkChunks.bulkAdd([
      { walkId: 'w1', fixes: draft.track.slice(half) },
      { walkId: 'w1', fixes: draft.track.slice(10, half) },
    ]);
    const walk = await finishWalk('w1', endOf(draft), db);
    expect(walk.track).toEqual(draft.track);
    expect(await db.walks.get('w1')).toEqual(walk);
    expect(await db.walkChunks.count()).toBe(0);
  });

  it('summarises on the fix clock when the page clock is out (N7)', async () => {
    // Fixes on their own clock; the walk's start and end 10 minutes ahead on the page's.
    const skew = 10 * 60_000;
    const draft = fixtureDraft('w1');
    const t0 = draft.track[0]!.t;
    const pause = { from: t0 + 60_000, to: t0 + 120_000 };
    await db.walks.put({ ...draft, startedAt: draft.startedAt + skew, pauses: [pause] });
    const walk = await finishWalk('w1', endOf(draft) + skew, db, -skew);
    const expected = summariseWalk({
      track: draft.track,
      startedAt: draft.startedAt,
      endedAt: endOf(draft),
      pauses: [pause],
      pace: DEFAULT_PACE,
    });
    expect(walk.durationSec).toBe(expected.durationSec);
    expect(walk.distanceM).toBe(expected.distanceM);
    // Stored as given, on the page clock.
    expect(walk.endedAt).toBe(endOf(draft) + skew);
  });

  it('is idempotent: a second call changes nothing and counts no extra visit', async () => {
    const draft = fixtureDraft('w1');
    await db.walks.put(draft);
    const first = await finishWalk('w1', endOf(draft), db);
    const parks = await db.parksSeen.toArray();
    const second = await finishWalk('w1', endOf(draft) + 60_000, db);
    expect(second).toEqual(first);
    expect(await db.parksSeen.toArray()).toEqual(parks);
    expect(parks.every((p) => p.visits === 1)).toBe(true);
  });

  it('purges loops nobody walked or saved after 7 days, but not the one just walked', async () => {
    await db.loops.put({ ...fixtureLoop, id: 'forgotten', createdAt: Date.now() - 9 * 86_400_000 });
    await db.loops.put({ ...fixtureLoop, createdAt: Date.now() - 9 * 86_400_000 });
    const draft = fixtureDraft('w1');
    await db.walks.put(draft);
    await finishWalk('w1', endOf(draft), db);
    expect((await db.loops.toArray()).map((l) => l.id)).toEqual([fixtureLoop.id]);
  });

  it('throws for an unknown walk', async () => {
    await expect(finishWalk('nope', 1, db)).rejects.toThrow('No walk nope');
  });

  it('takes green share and parks from the loop it followed', async () => {
    const draft = fixtureDraft('w1');
    await db.walks.put(draft);
    const walk = await finishWalk('w1', endOf(draft), db);
    expect(walk.greenShare).toBe(fixtureLoop.greenShare);
    expect(walk.parksPassed).toEqual(fixtureLoop.parksPassed);
    expect(walk.newParks).toEqual(fixtureLoop.parksPassed);
  });

  it('shows a park as new exactly once across walks', async () => {
    await db.walks.bulkPut([fixtureDraft('w1'), fixtureDraft('w2')]);
    const first = await finishWalk('w1', 1_000, db);
    const second = await finishWalk('w2', 2_000, db);
    expect(first.newParks).toHaveLength(3);
    expect(second.parksPassed).toHaveLength(3);
    expect(second.newParks).toEqual([]);
    const seen = await db.parksSeen.toArray();
    expect(seen).toHaveLength(3);
    expect(seen.every((p) => p.visits === 2 && p.firstSeenAt === 1_000)).toBe(true);
  });

  it('counts only the parks reached on a part-walked loop', async () => {
    await db.walks.put(fixtureDraft('w1', { fraction: 0.5 }));
    const walk = await finishWalk('w1', 1_000, db);
    expect(walk.parksPassed.length).toBeGreaterThan(0);
    expect(walk.parksPassed.length).toBeLessThan(3);
    expect(walk.parksPassed).toEqual(fixtureLoop.parksPassed.slice(0, walk.parksPassed.length));
    expect(walk.greenShare).toBe(fixtureLoop.greenShare);
  });

  it('borrows nothing from the loop for a walk that barely left the start', async () => {
    await db.walks.put(fixtureDraft('w1', { fraction: 0.05 }));
    const walk = await finishWalk('w1', 1_000, db);
    expect(walk.greenShare).toBe(0);
    expect(walk.parksPassed).toEqual([]);
  });

  it('gives a free walk (no loop) no green share and no parks', async () => {
    await db.walks.put(fixtureDraft('w1', { loopId: null }));
    const walk = await finishWalk('w1', 1_000, db);
    expect(walk.greenShare).toBe(0);
    expect(walk.parksPassed).toEqual([]);
    expect(await db.parksSeen.count()).toBe(0);
  });

  it('gives a walk of an unsaved loop no green share and no parks', async () => {
    await db.walks.put(fixtureDraft('w1', { loopId: 'not-stored' }));
    const walk = await finishWalk('w1', 1_000, db);
    expect(walk.greenShare).toBe(0);
    expect(walk.parksPassed).toEqual([]);
  });
});

describe('measuresFromLoop', () => {
  it('ignores a loop the walk did not follow', () => {
    const far = [
      { lat: 51.5, lng: -0.1, t: 0, accuracy: 5 },
      { lat: 51.501, lng: -0.1, t: 60_000, accuracy: 5 },
    ];
    expect(measuresFromLoop({ cleanTrack: far, distanceM: 2400 }, fixtureLoop)).toEqual({
      greenShare: 0,
      parksPassed: [],
    });
  });
});
