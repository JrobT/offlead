import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OffleadDB } from '../../lib/db/schema';
import { finishWalk } from './finishWalk';
import { endOf, fixtureDraft, fixtureLoop } from './fixtures';

const trackWalkCompleted = vi.fn();
vi.mock('../../lib/telemetry', () => ({
  trackWalkCompleted: (...args: unknown[]) => trackWalkCompleted(...args),
}));

let db: OffleadDB;
let n = 0;
beforeEach(async () => {
  trackWalkCompleted.mockClear();
  db = new OffleadDB(`test-finish-telemetry-${n++}`);
  await db.loops.put(fixtureLoop);
});
afterEach(async () => {
  db.close();
  await db.delete();
});

describe('finishWalk telemetry (walk_completed)', () => {
  it('counts a finished walk once, with durations and distances only', async () => {
    const draft = fixtureDraft('w1');
    await db.walks.put(draft);
    const walk = await finishWalk('w1', endOf(draft), db);
    await finishWalk('w1', endOf(draft) + 60_000, db);
    expect(trackWalkCompleted).toHaveBeenCalledTimes(1);
    expect(trackWalkCompleted).toHaveBeenCalledWith(
      walk.durationSec,
      walk.distanceM,
      fixtureLoop.distanceM,
    );
  });

  it('does not count a finish whose transaction aborted (N2)', async () => {
    const draft = fixtureDraft('w2');
    await db.walks.put(draft);
    // The walk is written, then the transaction fails (as a later write in it would).
    const realPut = db.walks.put.bind(db.walks);
    vi.spyOn(db.walks, 'put').mockImplementationOnce((async (walk: never) => {
      await realPut(walk);
      throw new Error('disk full');
    }) as unknown as typeof db.walks.put);
    await expect(finishWalk('w2', endOf(draft), db)).rejects.toThrow('disk full');
    expect(trackWalkCompleted).not.toHaveBeenCalled();
    expect((await db.walks.get('w2'))!.recording).toBe(true);
  });
});
