import { SCHEMA_VERSION, type Walk } from '@offlead/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db/schema';
import { loadHighlights, monthOf, pickHighlights, weekOf, type WalkFacts } from './highlights';

// Local times, so the tests hold in any time zone. 2026-10-28 is a Wednesday.
const at = (day: number, hour = 8, month = 9) => new Date(2026, month, day, hour).getTime();

const facts = (id: string, startedAt: number, distanceM: number, greenShare = 0.5): WalkFacts => ({
  id,
  startedAt,
  distanceM,
  greenShare,
});

const walk = (
  id: string,
  startedAt: number,
  distanceM: number,
  greenShare = 0.5,
  newParks: string[] = [],
) => ({ ...facts(id, startedAt, distanceM, greenShare), newParks });

describe('weekOf and monthOf', () => {
  it('runs weeks Monday to Monday and months 1st to 1st, in local time', () => {
    expect(weekOf(at(28))).toEqual([at(26, 0), at(2, 0, 10)]);
    expect(weekOf(at(26, 0))).toEqual([at(26, 0), at(2, 0, 10)]);
    expect(weekOf(at(1, 23, 10))).toEqual([at(26, 0), at(2, 0, 10)]); // Sunday 1 Nov
    expect(monthOf(at(28))).toEqual([at(1, 0), at(1, 0, 10)]);
  });
});

describe('pickHighlights', () => {
  it('says "First walk" only when nothing came before', () => {
    expect(pickHighlights(walk('w', at(28), 3000), [], false)).toEqual([{ kind: 'first' }]);
    expect(pickHighlights(walk('w', at(28), 3000), [], true)).toEqual([]);
  });

  it('counts new parks', () => {
    expect(pickHighlights(walk('w', at(28), 3000, 0.5, ['a', 'b', 'c']), [], true)).toEqual([
      { kind: 'newParks', count: 3 },
    ]);
  });

  it('is the longest this month only when longer than every other walk this month', () => {
    const others = [facts('a', at(3), 2500), facts('b', at(20), 2900)];
    expect(pickHighlights(walk('w', at(28), 3000), others, true)).toContainEqual({
      kind: 'longestMonth',
    });
    // Equal at the shown precision (3.0 km both) is not longer.
    expect(
      pickHighlights(walk('w', at(28), 3000), [...others, facts('c', at(5), 3040)], true),
    ).not.toContainEqual({ kind: 'longestMonth' });
    // A longer walk next month does not count; alone in its month, nothing to beat.
    expect(pickHighlights(walk('w', at(28), 3000), [facts('n', at(2, 8, 10), 9000)], true)).toEqual(
      [],
    );
  });

  it('is the greenest this week only against measured walks of the same week', () => {
    const w = walk('w', at(28), 3000, 0.62);
    expect(pickHighlights(w, [facts('a', at(26), 1000, 0.4)], true)).toContainEqual({
      kind: 'greenestWeek',
    });
    // Same whole percent: not greener.
    expect(pickHighlights(w, [facts('a', at(26), 1000, 0.618)], true)).not.toContainEqual({
      kind: 'greenestWeek',
    });
    // Only unmeasured (free) walks, or walks from last week: nothing to compare.
    expect(
      pickHighlights(w, [facts('a', at(27), 1000, 0), facts('b', at(25), 1000, 0.1)], true),
    ).not.toContainEqual({ kind: 'greenestWeek' });
    // An unmeasured walk is never the greenest.
    expect(
      pickHighlights(walk('w', at(28), 3000, 0), [facts('a', at(27), 1000, 0.3)], true),
    ).not.toContainEqual({ kind: 'greenestWeek' });
  });

  it('keeps the order and stops at three', () => {
    const w = walk('w', at(28), 5000, 0.9, ['p']);
    const others = [facts('a', at(27), 1000, 0.2)];
    expect(pickHighlights(w, others, true).map((h) => h.kind)).toEqual([
      'newParks',
      'longestMonth',
      'greenestWeek',
    ]);
    expect(pickHighlights(w, others, false).map((h) => h.kind)).toEqual([
      'first',
      'newParks',
      'longestMonth',
    ]);
  });
});

const stored = (id: string, startedAt: number, distanceM: number, extra: Partial<Walk> = {}) =>
  ({
    id,
    startedAt,
    endedAt: startedAt + 60_000,
    durationSec: 1800,
    movingSec: 1800,
    distanceM,
    stepsEst: 3000,
    goal: { kind: 'time', minutes: 30 },
    track: [],
    greenShare: 0.5,
    parksPassed: [],
    newParks: [],
    schemaVersion: SCHEMA_VERSION,
    syncState: 'local',
    ...extra,
  }) as Walk;

describe('loadHighlights', () => {
  beforeEach(async () => {
    await Promise.all([db.walks.clear(), db.parksSeen.clear()]);
  });

  it('reads the walks around this one, leaving out itself and drafts', async () => {
    const me = stored('me', at(28), 4000, { greenShare: 0.7 });
    await db.walks.bulkPut([
      me,
      stored('older', at(3), 2000, { greenShare: 0.6 }),
      stored('draft', at(27), 9000, { recording: true }),
    ]);
    expect(await loadHighlights(db, me)).toEqual([{ kind: 'longestMonth' }]);
  });

  it('calls the only walk on the phone the first, unless a park was seen before it', async () => {
    const me = stored('me', at(28), 4000);
    await db.walks.put(me);
    expect(await loadHighlights(db, me)).toEqual([{ kind: 'first' }]);
    await db.parksSeen.put({ parkId: 'osm:w1', firstSeenAt: at(1), visits: 1 });
    expect(await loadHighlights(db, me)).toEqual([]);
  });
});
