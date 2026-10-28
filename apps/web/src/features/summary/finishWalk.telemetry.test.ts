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
});
