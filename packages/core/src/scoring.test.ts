import { describe, expect, it } from 'vitest';
import type { LoopCandidate } from './api';
import { lineLengthMeters, outAndBackRatio, prepareAreas } from './geometry';
import { goalToDistance, type Goal } from './goal';
import {
  clearsUsualBar,
  closenessToTarget,
  FILL_MAX_ROAD_SHARE,
  FILL_TOLERANCE,
  GREEN_AROUND_RADIUS_M,
  loopTier,
  STREET_FILL_MAX_ROAD_SHARE,
  SPARSE_GREEN_MIN_SHARE,
  isMostlyOutAndBack,
  measureLoop,
  MIN_GREEN_SHARE,
  MOSTLY_OUT_AND_BACK,
  qualityBarReason,
  RETRACED_SOFT_LIMIT,
  retracedPenalty,
  minGreenShareFor,
  pickBest,
  SCORE_WEIGHTS,
  scoreCandidates,
  scoreLoop,
  SELF_TOUCH_CAP,
  STRICT_MAX_ROAD_SHARE,
  STRICT_MAX_SELF_TOUCHES,
  trimCandidate,
  withinWindow,
  type LoopMetrics,
  type ScoredLoop,
} from './scoring';
import { lineM, rect } from './test-helpers';

function metrics(overrides: Partial<LoopMetrics> = {}): LoopMetrics {
  return {
    distanceMeters: 2880,
    targetMeters: 2880,
    greenShare: 0.5,
    retraced: 0,
    stemMeters: 0,
    selfTouches: 0,
    spursTrimmed: 0,
    spurMeters: 0,
    detoursTrimmed: 0,
    detourMeters: 0,
    recentOverlap: 0,
    offLead: 0,
    pinCount: 0,
    isFavourite: false,
    ...overrides,
  };
}

/** A closed rectangular loop in metres, as a candidate. */
function rectLoop(
  seed: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  distanceMeters?: number,
): LoopCandidate {
  const coordinates = lineM([x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]);
  const length = lineLengthMeters(coordinates);
  return {
    seed,
    distanceMeters: distanceMeters ?? length,
    durationSeconds: (distanceMeters ?? length) / 1.2,
    coordinates,
  };
}

/** A scored loop with the given metrics and a forced total. */
function asScored(candidate: LoopCandidate, m: LoopMetrics, total: number): ScoredLoop {
  return {
    candidate,
    original: candidate,
    spurs: [],
    detours: [],
    metrics: m,
    score: { ...scoreLoop(m), total },
  };
}

function scored(seed: number, total: number, overrides: Partial<LoopMetrics> = {}): ScoredLoop {
  const candidate = rectLoop(seed, seed * 1000, 0, seed * 1000 + 600, 840);
  return asScored(candidate, metrics(overrides), total);
}

describe('withinWindow', () => {
  it('accepts ±10% of the target, inclusive', () => {
    expect(withinWindow(2880, 2880)).toBe(true);
    expect(withinWindow(2592, 2880)).toBe(true);
    expect(withinWindow(3168, 2880)).toBe(true);
    expect(withinWindow(2591, 2880)).toBe(false);
    expect(withinWindow(3169, 2880)).toBe(false);
  });

  it('agrees with goalToDistance at the window edges', () => {
    const goals: Goal[] = [
      { kind: 'time', minutes: 20 },
      { kind: 'time', minutes: 40 },
      { kind: 'time', minutes: 60 },
      { kind: 'steps', steps: 5000 },
    ];
    for (const goal of goals) {
      const { target, min, max } = goalToDistance(goal);
      expect(withinWindow(min, target)).toBe(true);
      expect(withinWindow(max, target)).toBe(true);
      expect(withinWindow(min - 1, target)).toBe(false);
      expect(withinWindow(max + 1, target)).toBe(false);
    }
  });
});

describe('closenessToTarget', () => {
  it('is 1 on target, 0.5 at 5% off and 0 at or past the window edge', () => {
    expect(closenessToTarget(2880, 2880)).toBe(1);
    expect(closenessToTarget(2880 * 1.05, 2880)).toBeCloseTo(0.5);
    expect(closenessToTarget(2880 * 0.95, 2880)).toBeCloseTo(0.5);
    expect(closenessToTarget(2880 * 1.1, 2880)).toBeCloseTo(0);
    expect(closenessToTarget(5000, 2880)).toBe(0);
    expect(closenessToTarget(100, 0)).toBe(0);
  });
});

describe('scoreLoop', () => {
  it('ranks greener loops higher', () => {
    expect(scoreLoop(metrics({ greenShare: 0.6 })).total).toBeGreaterThan(
      scoreLoop(metrics({ greenShare: 0.4 })).total,
    );
  });

  it('lets green dominate: 10 points of green beat a perfect hit on the target', () => {
    const greenerButOff = scoreLoop(metrics({ greenShare: 0.6, distanceMeters: 2880 * 1.09 }));
    const exactButGrey = scoreLoop(metrics({ greenShare: 0.5, distanceMeters: 2880 }));
    expect(greenerButOff.total).toBeGreaterThan(exactButGrey.total);
  });

  it('penalises retracing, high values much more than low ones', () => {
    const loop = scoreLoop(metrics({ retraced: 0 }));
    const spur = scoreLoop(metrics({ retraced: 0.1 }));
    const lollipop = scoreLoop(metrics({ retraced: 0.25 }));
    // Below the soft limit: the gentle slope only.
    expect(spur.parts.retraced).toBeCloseTo(-SCORE_WEIGHTS.retraced * 0.1);
    expect(retracedPenalty(RETRACED_SOFT_LIMIT)).toBeCloseTo(
      SCORE_WEIGHTS.retraced * RETRACED_SOFT_LIMIT,
    );
    // Above it, the excess slope adds on.
    expect(lollipop.parts.retraced).toBeCloseTo(
      -(SCORE_WEIGHTS.retraced * 0.25 + SCORE_WEIGHTS.retracedExcess * 0.1),
    );
    expect(retracedPenalty(0.3) - retracedPenalty(0.2)).toBeGreaterThan(
      2 * (retracedPenalty(0.1) - retracedPenalty(0)),
    );
    expect(lollipop.total).toBeLessThan(spur.total);
    expect(spur.total).toBeLessThan(loop.total);
    // A loop retracing a quarter of itself needs ~35 more points of green
    // to beat a proper loop.
    expect(scoreLoop(metrics({ greenShare: 0.9, retraced: 0.25 })).total).toBeGreaterThan(
      loop.total,
    );
    expect(scoreLoop(metrics({ greenShare: 0.8, retraced: 0.25 })).total).toBeLessThan(loop.total);
  });

  it('no longer measures the old opposite-direction out-and-back while scoring', () => {
    // outAndBackRatio is spike output only now (it was the slowest step).
    const [s] = scoreCandidates([rectLoop(1, 0, 0, 600, 840)], {
      targetMeters: 2880,
      green: [],
    });
    expect('outAndBack' in s!.metrics).toBe(false);
  });

  it('rewards park paths and penalises roads, when the router sent way kinds', () => {
    const plain = scoreLoop(metrics());
    expect(plain.parts.parkPath).toBe(0);
    expect(plain.parts.road).toBe(0);
    const ways = scoreLoop(metrics({ parkPathShare: 0.5, roadShare: 0.25, pathShare: 0.6 }));
    expect(ways.parts.parkPath).toBeCloseTo(SCORE_WEIGHTS.parkPath * 0.5);
    expect(ways.parts.road).toBeCloseTo(-SCORE_WEIGHTS.road * 0.25);
    expect(SCORE_WEIGHTS.parkPath).toBe(0.6);
    expect(SCORE_WEIGHTS.road).toBe(0.4);
    // The founder's case: the same green share, through the park on paths
    // vs round it on the pavement, is not a close call.
    const throughPark = scoreLoop(
      metrics({ greenShare: 0.4, parkPathShare: 0.35, roadShare: 0.5 }),
    );
    const roundPark = scoreLoop(metrics({ greenShare: 0.4, parkPathShare: 0, roadShare: 0.9 }));
    expect(throughPark.total - roundPark.total).toBeGreaterThan(0.3);
    // Even a greener loop on roads loses to a park-path loop.
    const greenerRoads = scoreLoop(metrics({ greenShare: 0.6, parkPathShare: 0, roadShare: 0.9 }));
    expect(throughPark.total).toBeGreaterThan(greenerRoads.total);
  });

  it('allows one self-touch and charges a little for each one after', () => {
    const clean = scoreLoop(metrics({ selfTouches: 0 }));
    const figureEight = scoreLoop(metrics({ selfTouches: 1 }));
    const messy = scoreLoop(metrics({ selfTouches: 4 }));
    expect(figureEight.total).toBeCloseTo(clean.total);
    expect(messy.parts.selfTouches).toBeCloseTo(-3 * SCORE_WEIGHTS.selfTouch);
    // Small: 3 extra touches cost about 12 points of green.
    expect(clean.total - messy.total).toBeLessThan(0.15);
  });

  it('caps the self-touch penalty at 5 touches', () => {
    expect(SELF_TOUCH_CAP).toBe(5);
    const atCap = scoreLoop(metrics({ selfTouches: SELF_TOUCH_CAP }));
    expect(atCap.parts.selfTouches).toBeCloseTo(-4 * SCORE_WEIGHTS.selfTouch);
    // The reviewer's 24-touch loop cost −0.92; now at most −0.16.
    expect(scoreLoop(metrics({ selfTouches: 24 })).parts.selfTouches).toBeCloseTo(
      atCap.parts.selfTouches,
    );
  });

  it('penalises overlap with recent walks, except for favourites', () => {
    const fresh = scoreLoop(metrics());
    const repeat = scoreLoop(metrics({ recentOverlap: 1 }));
    const favourite = scoreLoop(metrics({ recentOverlap: 1, isFavourite: true }));
    expect(repeat.total).toBeCloseTo(fresh.total - SCORE_WEIGHTS.variety);
    expect(favourite.total).toBeCloseTo(fresh.total);
    expect(favourite.parts.variety).toBe(0);
  });

  it('keeps the off-lead and pin placeholders at 0 until they are supplied', () => {
    const plain = scoreLoop(metrics());
    expect(plain.parts.offLead).toBe(0);
    expect(plain.parts.pins).toBe(0);
    const later = scoreLoop(metrics({ offLead: 1, pinCount: 12 }));
    expect(later.parts.offLead).toBeCloseTo(SCORE_WEIGHTS.offLead);
    expect(later.parts.pins).toBeCloseTo(SCORE_WEIGHTS.pins * 5); // capped at 5 pins
  });

  it('sums its parts and reports the window', () => {
    const s = scoreLoop(
      metrics({
        greenShare: 0.7,
        retraced: 0.1,
        selfTouches: 3,
        parkPathShare: 0.3,
        roadShare: 0.2,
        recentOverlap: 0.2,
      }),
    );
    const sum = Object.values(s.parts).reduce((a, b) => a + b, 0);
    expect(s.total).toBeCloseTo(sum);
    expect(s.inWindow).toBe(true);
    expect(scoreLoop(metrics({ distanceMeters: 4000 })).inWindow).toBe(false);
  });

  it('clamps out-of-range inputs', () => {
    expect(scoreLoop(metrics({ greenShare: 1.5 })).parts.green).toBe(1);
    expect(scoreLoop(metrics({ greenShare: -1 })).parts.green).toBe(0);
  });

  it('takes custom weights', () => {
    const weights = { ...SCORE_WEIGHTS, green: 2 };
    expect(scoreLoop(metrics({ greenShare: 0.5 }), weights).parts.green).toBe(1);
  });
});

describe('scoreCandidates', () => {
  // A 600 × 600 m park; each loop is 2,880 m (a 40-minute target).
  const park = prepareAreas([rect(0, 0, 600, 600)]);
  const target = 2880;

  it('measures green share, out-and-back and variety for real geometry', () => {
    const inPark = rectLoop(1, 20, 20, 580, 900); // partly in the park
    const onStreets = rectLoop(2, 1000, 0, 1560, 880); // nowhere near it
    const [a, b] = scoreCandidates([inPark, onStreets], { targetMeters: target, green: park });
    expect(a!.metrics.greenShare).toBeGreaterThan(0.5);
    expect(b!.metrics.greenShare).toBe(0);
    expect(outAndBackRatio(a!.candidate.coordinates)).toBeLessThan(0.01);
    expect(a!.metrics.retraced).toBe(0);
    expect(a!.metrics.selfTouches).toBe(0);
    expect(a!.metrics.spursTrimmed).toBe(0);
    // No way kinds from this router: those shares are unknown, not 0.
    expect(a!.metrics.roadShare).toBeUndefined();
    expect(a!.metrics.parkPathShare).toBeUndefined();
    expect(a!.score.total).toBeGreaterThan(b!.score.total);
  });

  it('ranks a loop walked in the last 7 days below an equal fresh loop', () => {
    // Two loops of the same shape and green share, side by side 40 m apart.
    const walked = rectLoop(1, 20, 20, 280, 1200);
    const fresh = rectLoop(2, 320, 20, 580, 1200);
    const scoredLoops = scoreCandidates([walked, fresh], {
      targetMeters: target,
      green: park,
      recentTracks: [walked.coordinates],
    });
    const [w, f] = scoredLoops;
    expect(w!.metrics.greenShare).toBeCloseTo(f!.metrics.greenShare, 2);
    expect(w!.metrics.recentOverlap).toBeCloseTo(1, 2);
    expect(f!.metrics.recentOverlap).toBe(0);
    const { picks } = pickBest(scoredLoops, 2);
    expect(picks.map((p) => p.candidate.seed)).toEqual([2, 1]);
  });

  it('waives the variety penalty for favourites', () => {
    const walked = rectLoop(1, 20, 20, 280, 1200);
    const [s] = scoreCandidates([walked], {
      targetMeters: target,
      green: park,
      recentTracks: [walked.coordinates],
      isFavourite: (c) => c.seed === 1,
    });
    expect(s!.score.parts.variety).toBe(0);
  });

  it('feeds the off-lead and pin hooks through', () => {
    const [s] = scoreCandidates([rectLoop(1, 0, 0, 600, 840)], {
      targetMeters: target,
      green: [rect(0, 0, 600, 600)],
      offLeadEstimate: () => 0.5,
      pinCount: () => 2,
    });
    expect(s!.metrics.offLead).toBe(0.5);
    expect(s!.metrics.pinCount).toBe(2);
  });
});

describe('pickBest', () => {
  it('returns the best three by score', () => {
    const loops = [scored(1, 0.2), scored(2, 0.9), scored(3, 0.5), scored(4, 0.7)];
    const result = pickBest(loops);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([2, 4, 3]);
    expect(result.dropped).toEqual([
      expect.objectContaining({
        reason: 'outranked',
        loop: expect.objectContaining({ candidate: loops[0]!.candidate }),
      }),
    ]);
    expect(result.shortfall).toBeNull();
  });

  it('drops loops outside the ±10% window and says why', () => {
    const tooLong = scored(1, 2, { distanceMeters: 3500 });
    const result = pickBest([tooLong, scored(2, 0.5), scored(3, 0.4), scored(4, 0.3)]);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([2, 3, 4]);
    const drop = result.dropped.find((d) => d.loop.candidate.seed === 1);
    expect(drop?.reason).toBe('out_of_window');
    expect(drop?.detail).toContain('+21.5%');
  });

  it('skips near-duplicates that share more than 60% of their length', () => {
    const best = rectLoop(1, 0, 0, 600, 840);
    // Same loop with one corner cut off: shares ~80% with the best.
    const nearCopy: LoopCandidate = {
      ...rectLoop(2, 0, 0, 600, 840),
      coordinates: lineM([0, 0], [600, 0], [600, 600], [400, 840], [0, 840], [0, 0]),
    };
    const different = rectLoop(3, 2000, 0, 2600, 840);
    const loops: ScoredLoop[] = [best, nearCopy, different].map((candidate, i) => {
      return asScored(candidate, metrics({ distanceMeters: 2880 }), 1 - i * 0.1);
    });
    const result = pickBest(loops);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([1, 3]);
    const drop = result.dropped.find((d) => d.loop.candidate.seed === 2);
    expect(drop?.reason).toBe('near_duplicate');
    expect(drop?.duplicateOf).toBe(1);
    expect(drop?.shared).toBeGreaterThan(0.6);
    expect(result.shortfall).toMatchObject({ reason: 'too_similar', inWindow: 3, duplicates: 1 });
  });

  it('blames duplicates, not the window, when a duplicate is what came up short', () => {
    // Only two loops fit the window and the second repeats the first.
    const best = rectLoop(1, 0, 0, 600, 840);
    const nearCopy: LoopCandidate = {
      ...rectLoop(2, 0, 0, 600, 840),
      coordinates: lineM([0, 0], [600, 0], [600, 600], [400, 840], [0, 840], [0, 0]),
    };
    const loops: ScoredLoop[] = [best, nearCopy].map((candidate, i) => {
      return asScored(candidate, metrics({ distanceMeters: 2880 }), 1 - i * 0.1);
    });
    const { picks, shortfall, counts } = pickBest(loops);
    expect(picks).toHaveLength(1);
    expect(shortfall).toEqual({
      reason: 'too_similar',
      candidates: 2,
      inWindow: 2,
      duplicates: 1,
      outAndBack: 0,
      belowBar: 0,
      messyShape: 0,
      mostlyRoads: 0,
      outAndBackPicks: 0,
      trimmedOutOfWindow: 0,
    });
    expect(counts).toEqual({
      candidates: 2,
      inWindow: 2,
      duplicates: 1,
      outAndBack: 0,
      belowBar: 0,
      messyShape: 0,
      mostlyRoads: 0,
      outAndBackPicks: 0,
      trimmedOutOfWindow: 0,
    });
  });

  it('hides mostly out-and-back loops and shows fewer (quality bar)', () => {
    const loops = [
      scored(1, 0.9, { retraced: MOSTLY_OUT_AND_BACK }),
      scored(2, 0.5, { retraced: 0.3 }),
      scored(3, 0.4, { retraced: 0.05 }),
      scored(4, 0.3, { retraced: 0.4, distanceMeters: 5000 }), // out of window: not counted
    ];
    const result = pickBest(loops);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([3]);
    expect(result.counts).toMatchObject({
      inWindow: 3,
      outAndBack: 2,
      belowBar: 2,
      outAndBackPicks: 0,
    });
    expect(result.shortfall?.reason).toBe('below_quality_bar');
    const hidden = result.dropped.filter((d) => d.reason === 'below_quality_bar');
    expect(hidden.map((d) => d.loop.candidate.seed)).toEqual([1, 2]);
    expect(hidden[0]?.detail).toBe(
      `${Math.round(metrics().greenShare * 100)}% green, 25% retraced`,
    );
  });

  it('hides barely green loops (under 15%)', () => {
    const loops = [
      scored(1, 0.9, { greenShare: 0.14 }),
      scored(2, 0.5, { greenShare: MIN_GREEN_SHARE }),
      scored(3, 0.4, { greenShare: 0.6 }),
    ];
    const result = pickBest(loops);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([2, 3]);
    expect(result.dropped[0]).toMatchObject({ reason: 'below_quality_bar' });
    expect(result.shortfall?.reason).toBe('below_quality_bar');
  });

  it('returns no loops, with the reason, when every fitting loop is weak', () => {
    const loops = [scored(1, 0.9, { greenShare: 0.02 }), scored(2, 0.5, { retraced: 0.35 })];
    const result = pickBest(loops);
    expect(result.picks).toEqual([]);
    expect(result.shortfall).toMatchObject({
      reason: 'below_quality_bar',
      inWindow: 2,
      belowBar: 2,
    });
  });

  it('names the quality bar when it hid more loops than duplicates did', () => {
    const best = rectLoop(1, 0, 0, 600, 840);
    const nearCopy: LoopCandidate = {
      ...rectLoop(2, 0, 0, 600, 840),
      coordinates: lineM([0, 0], [600, 0], [600, 600], [400, 840], [0, 840], [0, 0]),
    };
    const good = metrics({ distanceMeters: 2880 });
    const loops: ScoredLoop[] = [
      asScored(best, good, 1),
      asScored(nearCopy, good, 0.9),
      scored(3, 0.5, { greenShare: 0.03 }),
      scored(4, 0.4, { greenShare: 0.0 }),
    ];
    const { picks, shortfall } = pickBest(loops);
    expect(picks).toHaveLength(1);
    expect(shortfall).toMatchObject({ reason: 'below_quality_bar', belowBar: 2, duplicates: 1 });
  });

  it('can turn the quality bar off for spike comparisons', () => {
    const loops = [scored(1, 0.9, { retraced: 0.3 }), scored(2, 0.5, { greenShare: 0.05 })];
    const result = pickBest(loops, 3, { qualityBar: false });
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([1, 2]);
    expect(result.counts.belowBar).toBe(0);
    expect(result.picks.filter(isMostlyOutAndBack).map((p) => p.candidate.seed)).toEqual([1]);
  });

  it('keeps loops that share less than 60%', () => {
    const a = rectLoop(1, 0, 0, 600, 840);
    // Shares only the 600 m south side (plus a little) of 2,880 m.
    const b = rectLoop(2, 0, -840, 600, 0);
    const loops: ScoredLoop[] = [a, b].map((candidate, i) => {
      return asScored(candidate, metrics({ distanceMeters: 2880 }), 1 - i * 0.1);
    });
    expect(pickBest(loops).picks).toHaveLength(2);
  });

  it('reports why it came up short, with counts', () => {
    expect(pickBest([scored(1, 1, { distanceMeters: 5000 })]).shortfall).toMatchObject({
      reason: 'none_in_window',
      candidates: 1,
      inWindow: 0,
    });
    expect(pickBest([scored(1, 1), scored(2, 0.5)]).shortfall).toMatchObject({
      reason: 'too_few_in_window',
      inWindow: 2,
      duplicates: 0,
    });
    expect(pickBest([]).shortfall?.reason).toBe('none_in_window');
  });

  it('honours n and breaks ties deterministically', () => {
    const loops = [scored(3, 0.5), scored(1, 0.5), scored(2, 0.5)];
    expect(pickBest(loops, 2).picks.map((p) => p.candidate.seed)).toEqual([1, 2]);
    expect(pickBest(loops, 1).picks).toHaveLength(1);
  });
});

describe('trimming small closed detours before measuring (C8)', () => {
  // A 600 × 500 m loop (2,200 m) whose first side loops round a 180 m
  // sub-loop and crosses itself at (300, 0): +180 m as the router sent it.
  const withDetour = (w: number, distanceMeters: number): LoopCandidate => ({
    seed: 9,
    distanceMeters,
    durationSeconds: Math.round(distanceMeters / 1.2),
    coordinates: lineM(
      [0, 0],
      [300, 0],
      [300 + w, 0],
      [300 + w, w],
      [300, w],
      [300, -30],
      [600, -30],
      [600, 500],
      [0, 500],
      [0, 0],
    ),
    wayKinds: [
      [0, 2, 'road'],
      [2, 5, 'path'],
      [5, 9, 'road'],
    ],
  });
  const park = prepareAreas([rect(0, 0, 600, 500)]);

  it('trimCandidate cuts the sub-loop, recomputes distance and duration and re-indexes way kinds', () => {
    const detour = withDetour(45, 2420);
    const { candidate, trimmedMeters, spurs, detours, detourMeters, spurMeters } =
      trimCandidate(detour);
    expect(spurs).toHaveLength(0);
    expect(spurMeters).toBe(0);
    expect(detours).toHaveLength(1);
    expect(detourMeters).toBeCloseTo(180, -1);
    expect(trimmedMeters).toBeCloseTo(detourMeters, 6);
    expect(candidate.distanceMeters).toBeCloseTo(2420 - detourMeters, 0);
    expect(candidate.durationSeconds).toBe(
      Math.round((detour.durationSeconds * candidate.distanceMeters) / 2420),
    );
    expect(lineLengthMeters(candidate.coordinates)).toBeLessThan(
      lineLengthMeters(detour.coordinates) - 170,
    );
    expect(candidate.seed).toBe(9);
    // Way kinds follow the vertices: the sub-loop's path is gone bar a stub.
    const last = candidate.wayKinds!.at(-1)!;
    expect(last[1]).toBe(candidate.coordinates.length - 1);
    expect(candidate.wayKinds!.filter(([, , kind]) => kind === 'path')).toHaveLength(1);
    // A longer lobe stays: the same object back.
    const lobe = withDetour(75, 2500);
    expect(trimCandidate(lobe).candidate).toBe(lobe);
  });

  it('counts a loop that cutting a detour alone took out of the window (review S1)', () => {
    // 2,420 m as sent is in the window for 2,600 m; 2,240 m without the 180 m sub-loop is not.
    const [s] = scoreCandidates([withDetour(45, 2420)], { targetMeters: 2600, green: park });
    expect(s!.spurs).toHaveLength(0);
    expect(s!.detours).toHaveLength(1);
    expect(s!.score.inWindow).toBe(false);
    const result = pickBest([s!]);
    expect(result.counts.trimmedOutOfWindow).toBe(1);
    expect(result.dropped[0]!.detail).toContain('(2420 m before cutting spurs and detours)');
    expect(result.shortfall).toMatchObject({ reason: 'shortened_by_trim', inWindow: 0 });
  });

  it('scoreCandidates measures the loop without the sub-loop and says what it cut', () => {
    const detour = withDetour(45, 2420);
    const [s] = scoreCandidates([detour], { targetMeters: 2240, green: park });
    expect(s!.original).toBe(detour);
    expect(s!.detours).toHaveLength(1);
    expect(s!.spurs).toHaveLength(0);
    expect(s!.metrics.detoursTrimmed).toBe(1);
    expect(s!.metrics.detourMeters).toBeCloseTo(180, -1);
    expect(s!.metrics.spursTrimmed).toBe(0);
    expect(s!.metrics.selfTouches).toBe(0);
    expect(s!.metrics.retraced).toBe(0);
    expect(measureLoop(detour, { targetMeters: 2240, green: park })).toEqual(s!.metrics);
  });

  it('a loop with a detour scores as well as the same loop without it, and no longer touches itself', () => {
    const detour = withDetour(45, 2420);
    const [withIt] = scoreCandidates([detour], { targetMeters: 2240, green: park });
    expect(withIt!.metrics.selfTouches).toBe(0);
    expect(withIt!.metrics.distanceMeters).toBeCloseTo(2240, -1);
    // Untrimmed, the loop is 8% over the target and touches itself once.
    expect(detour.distanceMeters / 2240).toBeGreaterThan(1.07);
    // The fixture streets are all road, so this checks the window, not the shape bar.
    expect(pickBest([withIt!], 1, { strictShape: false }).picks).toHaveLength(1);
  });

  it('a lobe longer than 200 m stays and is charged as a self-touch', () => {
    const lobe = withDetour(75, 2500);
    const [s] = scoreCandidates([lobe], { targetMeters: 2500, green: park });
    expect(s!.detours).toHaveLength(0);
    expect(s!.metrics.detoursTrimmed).toBe(0);
    expect(s!.metrics.selfTouches).toBe(1);
  });
});

describe('trimming spurs before measuring', () => {
  // A 600 × 840 m loop (2,880 m) with a 150 m dead end off its east side.
  const withSpur: LoopCandidate = {
    seed: 7,
    distanceMeters: 3180,
    durationSeconds: 2650,
    coordinates: lineM(
      [0, 0],
      [600, 0],
      [600, 400],
      [750, 400],
      [600, 400],
      [600, 840],
      [0, 840],
      [0, 0],
    ),
    wayKinds: [
      [0, 2, 'road'],
      [2, 4, 'path'],
      [4, 7, 'road'],
    ],
  };
  const park = prepareAreas([rect(0, 0, 600, 600)]);

  it('trimCandidate cuts the stub, recomputes distance and duration, and re-indexes way kinds', () => {
    const { candidate, trimmedMeters, spurs } = trimCandidate(withSpur);
    expect(spurs).toHaveLength(1);
    expect(trimmedMeters).toBeCloseTo(300, 0);
    expect(candidate.distanceMeters).toBeCloseTo(2880, 0);
    expect(candidate.durationSeconds).toBe(Math.round((2650 * candidate.distanceMeters) / 3180));
    expect(lineLengthMeters(candidate.coordinates)).toBeCloseTo(2880, 0);
    expect(candidate.wayKinds).toEqual([[0, candidate.coordinates.length - 1, 'road']]);
    expect(candidate.seed).toBe(7);
    // Nothing to cut: the same object back.
    const plain = rectLoop(1, 0, 0, 600, 840);
    expect(trimCandidate(plain).candidate).toBe(plain);
  });

  it('scoreCandidates measures and returns the trimmed loop, keeping the original', () => {
    const [s] = scoreCandidates([withSpur], { targetMeters: 2880, green: park });
    expect(s!.original).toBe(withSpur);
    expect(s!.spurs).toHaveLength(1);
    expect(s!.candidate.coordinates.length).toBe(withSpur.coordinates.length - 2);
    expect(s!.metrics.spursTrimmed).toBe(1);
    expect(s!.metrics.spurMeters).toBeCloseTo(300, 0);
    // Measured without the stub: in the window, no fold, no self-touch.
    expect(s!.metrics.distanceMeters).toBeCloseTo(2880, 0);
    expect(s!.score.inWindow).toBe(true);
    expect(s!.metrics.retraced).toBe(0);
    expect(s!.metrics.selfTouches).toBe(0);
    // All road once the path stub is gone; none of it is park path.
    expect(s!.metrics.roadShare).toBeCloseTo(1, 3);
    expect(s!.metrics.parkPathShare).toBe(0);
    // measureLoop trims too.
    expect(measureLoop(withSpur, { targetMeters: 2880, green: park })).toEqual(s!.metrics);
  });

  it('a spur no longer pushes a loop out of the window', () => {
    // Untrimmed, this loop is 10.4% over the target.
    expect(withSpur.distanceMeters / 2880).toBeGreaterThan(1.1);
    const [s] = scoreCandidates([withSpur], { targetMeters: 2880, green: park });
    // All road (see above), so this checks the window, not the shape bar.
    expect(pickBest([s!], 1, { strictShape: false }).picks).toHaveLength(1);
  });

  it('counts loops that cutting spurs took out of the window, and names it in the shortfall', () => {
    // Sent at 2,950 m (in the window for 3,000), really 2,650 m without its stub.
    const padded: LoopCandidate = { ...withSpur, seed: 8, distanceMeters: 2950 };
    const [s] = scoreCandidates([padded], { targetMeters: 3000, green: park });
    expect(s!.score.inWindow).toBe(false);
    const result = pickBest([s!]);
    expect(result.counts.trimmedOutOfWindow).toBe(1);
    expect(result.dropped[0]).toMatchObject({ reason: 'out_of_window' });
    expect(result.dropped[0]!.detail).toContain('(2950 m before cutting spurs and detours)');
    // Nothing else fitted, so that's the reason rather than none_in_window.
    expect(result.shortfall).toMatchObject({ reason: 'shortened_by_trim', inWindow: 0 });
    // With a good loop in the window, the trim is still blamed if it hid most.
    const good = scored(9, 0.5, { distanceMeters: 3000, targetMeters: 3000 });
    expect(pickBest([s!, good]).shortfall?.reason).toBe('shortened_by_trim');
    // A loop that was never in the window isn't counted.
    const [far] = scoreCandidates([{ ...withSpur, seed: 10, distanceMeters: 4000 }], {
      targetMeters: 3000,
      green: park,
    });
    expect(pickBest([far!]).counts.trimmedOutOfWindow).toBe(0);
    expect(pickBest([far!]).shortfall?.reason).toBe('none_in_window');
  });
});

describe('quality bar with the any-direction retrace', () => {
  it('hides a loop that walks its lap twice, which the old measure called clean', () => {
    const lap: [number, number][] = [
      [0, 0],
      [600, 0],
      [600, 840],
      [0, 840],
      [0, 0],
    ];
    const twice: LoopCandidate = {
      seed: 1,
      distanceMeters: 5760,
      durationSeconds: 4800,
      coordinates: lineM(...lap, ...lap.slice(1)),
    };
    const [s] = scoreCandidates([twice], {
      targetMeters: 5760,
      green: [rect(-100, -100, 700, 1000)],
    });
    expect(outAndBackRatio(s!.candidate.coordinates)).toBeLessThan(0.01);
    expect(s!.metrics.retraced).toBeGreaterThan(0.45);
    expect(isMostlyOutAndBack(s!)).toBe(true);
    expect(pickBest([s!]).dropped[0]).toMatchObject({ reason: 'below_quality_bar' });
  });
});

describe('the strict shape bar (PickOptions.strictShape, on by default)', () => {
  const messy = (seed: number, total: number) =>
    scored(seed, total, { selfTouches: STRICT_MAX_SELF_TOUCHES + 1 });
  const roads = (seed: number, total: number) =>
    scored(seed, total, { roadShare: STRICT_MAX_ROAD_SHARE + 0.05 });

  it('is on by default: messy and mostly-road loops are hidden without any option', () => {
    expect(STRICT_MAX_SELF_TOUCHES).toBe(2);
    expect(STRICT_MAX_ROAD_SHARE).toBe(0.5);
    const result = pickBest([messy(1, 0.9), roads(2, 0.8), scored(3, 0.7)]);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([3]);
    expect(result.counts).toMatchObject({ messyShape: 1, mostlyRoads: 1 });
    expect(qualityBarReason(messy(1, 1))).toBe('messy_shape');
    expect(qualityBarReason(roads(2, 1))).toBe('mostly_roads');
  });

  it('can be switched off, and then both are shown (spike comparisons only)', () => {
    const result = pickBest([messy(1, 0.9), roads(2, 0.8), scored(3, 0.7)], 3, {
      strictShape: false,
    });
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([1, 2, 3]);
    expect(result.counts).toMatchObject({ messyShape: 0, mostlyRoads: 0 });
    expect(qualityBarReason(messy(1, 1), { strictShape: false })).toBeNull();
  });

  it('hides more than 2 self-touches as messy_shape, and says so', () => {
    const result = pickBest([messy(1, 0.9), scored(2, 0.8, { selfTouches: 2 }), scored(3, 0.7)]);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([2, 3]);
    expect(result.dropped[0]).toMatchObject({
      reason: 'messy_shape',
      detail: 'comes back onto itself in 3 places',
    });
    expect(result.shortfall).toMatchObject({ reason: 'messy_shape', messyShape: 1, belowBar: 0 });
  });

  it('hides loops over 50% road as mostly_roads, keeps exactly 50%, and needs way kinds', () => {
    const result = pickBest([
      roads(1, 0.9),
      scored(2, 0.8, { roadShare: STRICT_MAX_ROAD_SHARE }),
      scored(3, 0.7),
    ]);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([2, 3]);
    expect(result.dropped[0]).toMatchObject({ reason: 'mostly_roads', detail: '55% on roads' });
    expect(result.shortfall).toMatchObject({ reason: 'mostly_roads', mostlyRoads: 1 });
    // No way kinds: never "mostly roads".
    expect(qualityBarReason(scored(4, 1))).toBeNull();
    // Exactly 50% is kept; just over is not.
    expect(qualityBarReason(scored(5, 1, { roadShare: 0.5 }))).toBeNull();
    expect(qualityBarReason(scored(6, 1, { roadShare: 0.501 }))).toBe('mostly_roads');
  });

  it('keeps the approved bar first, and names whichever hid most', () => {
    // Barely green and messy: the approved reason wins.
    const both = scored(1, 0.9, { greenShare: 0.05, selfTouches: 5 });
    expect(qualityBarReason(both)).toBe('below_quality_bar');
    const result = pickBest([both, messy(2, 0.8), messy(3, 0.7), scored(4, 0.6)]);
    expect(result.counts).toMatchObject({ belowBar: 1, messyShape: 2, mostlyRoads: 0 });
    expect(result.shortfall?.reason).toBe('messy_shape');
    // A tie goes to the approved bar.
    const tie = pickBest([both, messy(2, 0.8), scored(3, 0.7)]);
    expect(tie.shortfall?.reason).toBe('below_quality_bar');
  });

  it('is skipped with the whole bar for spike comparisons', () => {
    const result = pickBest([messy(1, 0.9), roads(2, 0.8)], 3, { qualityBar: false });
    expect(result.picks).toHaveLength(2);
  });
});

describe('the short-walk green bar (C6)', () => {
  it('is 10% up to 45 minutes of walking, 15% above', () => {
    expect(minGreenShareFor(20 * 72)).toBe(0.1);
    expect(minGreenShareFor(45 * 72)).toBe(0.1);
    expect(minGreenShareFor(60 * 72)).toBe(0.15);
  });

  it('picks every loop over 15% green before any 10–15% one, whatever the score', () => {
    const lessGreenTopScore = scored(1, 9, { greenShare: 0.12 });
    const green = scored(2, 5, { greenShare: 0.4 });
    const alsoGreen = scored(3, 4, { greenShare: 0.2 });
    const lessGreen = scored(4, 3, { greenShare: 0.11 });
    const tooGrey = scored(5, 8, { greenShare: 0.08 });
    const { picks } = pickBest([lessGreenTopScore, green, alsoGreen, lessGreen, tooGrey], 3, {
      minGreenShare: 0.1,
    });
    expect(picks.map((p) => p.candidate.seed)).toEqual([2, 3, 1]);
  });

  it('still hides 10–15% loops at the usual bar', () => {
    const { picks } = pickBest([scored(1, 9, { greenShare: 0.12 }), scored(2, 5)], 3);
    expect(picks.map((p) => p.candidate.seed)).toEqual([2]);
  });
});

describe('the bars where little is green round the start (decision 70)', () => {
  const short = 20 * 72;
  const long = 60 * 72;

  it('comes down to the share of green round the start, never below 3%', () => {
    expect(GREEN_AROUND_RADIUS_M).toBe(500);
    expect(SPARSE_GREEN_MIN_SHARE).toBe(0.03);
    // Green round the start: the usual bar.
    expect(minGreenShareFor(short, 0.3)).toBe(0.1);
    expect(minGreenShareFor(long, 0.3)).toBe(0.15);
    // Less green than the usual bar: that share.
    expect(minGreenShareFor(short, 0.06)).toBe(0.06);
    expect(minGreenShareFor(long, 0.12)).toBe(0.12);
    // A city centre with 1% green within 500 m: the floor.
    expect(minGreenShareFor(short, 0.01)).toBe(0.03);
    expect(minGreenShareFor(long, 0)).toBe(0.03);
    // Without it (or not a number), the usual bar.
    expect(minGreenShareFor(short)).toBe(0.1);
    expect(minGreenShareFor(short, Number.NaN)).toBe(0.1);
  });

  it('lets loops up to 60% road fill a gap, but never above it', () => {
    expect(FILL_MAX_ROAD_SHARE).toBe(0.6);
    const opts = { minGreenShare: 0.15, maxRoadShare: FILL_MAX_ROAD_SHARE };
    expect(qualityBarReason(scored(1, 1, { roadShare: 0.6 }), opts)).toBeNull();
    expect(qualityBarReason(scored(2, 1, { roadShare: 0.61 }), opts)).toBe('mostly_roads');
    // Without the option, decision 57's 50% still holds.
    expect(qualityBarReason(scored(3, 1, { roadShare: 0.55 }))).toBe('mostly_roads');
  });

  it('ranks loops in bands: over 15% green, then 10 to 15%, then what only a lowered bar lets through', () => {
    expect(loopTier(scored(1, 1, { greenShare: 0.2, roadShare: 0.5 }))).toBe(0);
    expect(loopTier(scored(2, 1, { greenShare: 0.12 }))).toBe(1);
    expect(loopTier(scored(3, 1, { greenShare: 0.06 }))).toBe(2);
    expect(loopTier(scored(4, 1, { greenShare: 0.5, roadShare: 0.55 }))).toBe(2);
  });

  it('picks every loop that clears the usual bars before any that only fills a gap, whatever the score', () => {
    const roady = scored(1, 9, { greenShare: 0.4, roadShare: 0.55 });
    const greyish = scored(2, 8, { greenShare: 0.05 });
    const green = scored(3, 2, { greenShare: 0.3 });
    const lessGreen = scored(4, 1, { greenShare: 0.11 });
    const opts = { minGreenShare: 0.03, maxRoadShare: FILL_MAX_ROAD_SHARE };
    expect(
      pickBest([roady, greyish, green, lessGreen], 3, opts).picks.map((p) => p.candidate.seed),
    ).toEqual([3, 4, 1]);
    // With room for all, the fill loops come last, by score.
    expect(
      pickBest([roady, greyish, green, lessGreen], 4, opts).picks.map((p) => p.candidate.seed),
    ).toEqual([3, 4, 1, 2]);
  });

  it('shows nothing new at the usual bars: the same picks as before', () => {
    const pool = [
      scored(1, 9, { greenShare: 0.12 }),
      scored(2, 5, { greenShare: 0.4 }),
      scored(3, 4, { greenShare: 0.2, roadShare: 0.55 }),
      scored(4, 3, { greenShare: 0.08 }),
    ];
    expect(pickBest(pool, 3, { minGreenShare: 0.1 }).picks.map((p) => p.candidate.seed)).toEqual([
      2, 1,
    ]);
  });

  it('says whether a loop clears the usual bars for its own target', () => {
    const at = (target: number) => ({ targetMeters: target, distanceMeters: target });
    expect(clearsUsualBar(scored(1, 1, { greenShare: 0.12, ...at(short) }))).toBe(true);
    expect(clearsUsualBar(scored(2, 1, { greenShare: 0.12, ...at(long) }))).toBe(false);
    expect(clearsUsualBar(scored(3, 1, { greenShare: 0.5, roadShare: 0.55 }))).toBe(false);
    expect(clearsUsualBar(scored(4, 1, { greenShare: 0.5, roadShare: 0.5 }))).toBe(true);
    expect(clearsUsualBar(scored(5, 1, { greenShare: 0.05, ...at(short) }))).toBe(false);
    // Outside the ±10% window it only fills a gap (decision 86), so the app keeps topping up.
    expect(clearsUsualBar(scored(6, 1, { greenShare: 0.5, distanceMeters: 3300 }))).toBe(false);
  });
});

describe('the street and length fill (decision 86)', () => {
  it('puts loops over 60% road in a band of their own, after every other', () => {
    expect(STREET_FILL_MAX_ROAD_SHARE).toBe(1);
    expect(loopTier(scored(1, 1, { greenShare: 0.5, roadShare: 0.6 }))).toBe(2);
    expect(loopTier(scored(2, 1, { greenShare: 0.5, roadShare: 0.61 }))).toBe(3);
    // Without way kinds, or with the strict bar off, road plays no part.
    expect(loopTier(scored(3, 1, { greenShare: 0.5 }))).toBe(0);
    expect(loopTier(scored(4, 1, { greenShare: 0.5, roadShare: 0.9 }), false)).toBe(0);
  });

  it('lets mostly-street loops fill a gap when they clear the green bar', () => {
    const opts = { minGreenShare: 0.1, maxRoadShare: STREET_FILL_MAX_ROAD_SHARE };
    const streets = scored(1, 9, { greenShare: 0.22, roadShare: 0.94 });
    const grey = scored(2, 9, { greenShare: 0.08, roadShare: 0.98 });
    const fill = scored(3, 1, { greenShare: 0.3, roadShare: 0.55 });
    const result = pickBest([streets, grey, fill], 3, opts);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([3, 1]);
    expect(result.dropped).toMatchObject([{ loop: grey, reason: 'below_quality_bar' }]);
    // Shape still counts.
    const messy = scored(4, 9, { greenShare: 0.3, roadShare: 0.9, selfTouches: 4 });
    expect(pickBest([messy], 3, opts).picks).toEqual([]);
  });

  it('fills from loops up to 20% off the target, closest first, never before the window', () => {
    expect(FILL_TOLERANCE).toBe(0.2);
    const opts = { minGreenShare: 0.1, fillTolerance: FILL_TOLERANCE };
    const inWindow = scored(1, 1, { greenShare: 0.2 });
    const long12 = scored(2, 9, { greenShare: 0.2, distanceMeters: 2880 * 1.12 });
    const short18 = scored(3, 9, { greenShare: 0.2, distanceMeters: 2880 * 0.82 });
    const long25 = scored(4, 9, { greenShare: 0.2, distanceMeters: 2880 * 1.25 });
    const result = pickBest([long25, short18, long12, inWindow], 3, opts);
    expect(result.picks.map((p) => p.candidate.seed)).toEqual([1, 2, 3]);
    expect(result.shortfall).toBeNull();
    expect(result.counts.inWindow).toBe(1);
    expect(result.dropped).toMatchObject([{ loop: long25, reason: 'out_of_window' }]);
    // A pick the window fills needs no stretch: the others are dropped as out of window.
    const full = pickBest(
      [long12, scored(5, 1, { greenShare: 0.2 }), scored(6, 1, { greenShare: 0.2 }), inWindow],
      3,
      opts,
    );
    expect(full.picks.map((p) => p.candidate.seed)).not.toContain(2);
    // Without the option, the window alone (as before).
    expect(pickBest([long12, inWindow], 3, { minGreenShare: 0.1 }).picks).toHaveLength(1);
  });

  it('takes a greener loop a little off the length before a mostly-street one in the window', () => {
    const opts = {
      minGreenShare: 0.1,
      maxRoadShare: STREET_FILL_MAX_ROAD_SHARE,
      fillTolerance: FILL_TOLERANCE,
    };
    const streets = scored(1, 9, { greenShare: 0.22, roadShare: 0.94 });
    const parkLong = scored(2, 1, { greenShare: 0.24, roadShare: 0.5, distanceMeters: 3300 });
    const streetsLong = scored(3, 9, { greenShare: 0.3, roadShare: 0.8, distanceMeters: 3200 });
    expect(
      pickBest([streetsLong, streets, parkLong], 3, opts).picks.map((p) => p.candidate.seed),
    ).toEqual([2, 1, 3]);
  });
});
