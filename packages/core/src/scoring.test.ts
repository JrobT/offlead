import { describe, expect, it } from 'vitest';
import type { LoopCandidate } from './api';
import { lineLengthMeters, prepareAreas } from './geometry';
import { goalToDistance, type Goal } from './goal';
import {
  closenessToTarget,
  isMostlyOutAndBack,
  MIN_GREEN_SHARE,
  MOSTLY_OUT_AND_BACK,
  OUT_AND_BACK_SOFT_LIMIT,
  outAndBackPenalty,
  pickBest,
  SCORE_WEIGHTS,
  scoreCandidates,
  scoreLoop,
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
    outAndBack: 0,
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

function scored(seed: number, total: number, overrides: Partial<LoopMetrics> = {}): ScoredLoop {
  const candidate = rectLoop(seed, seed * 1000, 0, seed * 1000 + 600, 840);
  const m = metrics(overrides);
  const score = scoreLoop(m);
  return { candidate, metrics: m, score: { ...score, total } };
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

  it('penalises out-and-back sections, high values much more than low ones', () => {
    const loop = scoreLoop(metrics({ outAndBack: 0 }));
    const spur = scoreLoop(metrics({ outAndBack: 0.1 }));
    const lollipop = scoreLoop(metrics({ outAndBack: 0.25 }));
    // Below the soft limit: the gentle slope only.
    expect(spur.parts.outAndBack).toBeCloseTo(-SCORE_WEIGHTS.outAndBack * 0.1);
    expect(outAndBackPenalty(OUT_AND_BACK_SOFT_LIMIT)).toBeCloseTo(
      SCORE_WEIGHTS.outAndBack * OUT_AND_BACK_SOFT_LIMIT,
    );
    // Above it, the excess slope adds on.
    expect(lollipop.parts.outAndBack).toBeCloseTo(
      -(SCORE_WEIGHTS.outAndBack * 0.25 + SCORE_WEIGHTS.outAndBackExcess * 0.1),
    );
    expect(outAndBackPenalty(0.3) - outAndBackPenalty(0.2)).toBeGreaterThan(
      2 * (outAndBackPenalty(0.1) - outAndBackPenalty(0)),
    );
    expect(lollipop.total).toBeLessThan(spur.total);
    expect(spur.total).toBeLessThan(loop.total);
    // A lollipop (half the walk is the stick) needs ~35 more points of green
    // to beat a proper loop.
    expect(scoreLoop(metrics({ greenShare: 0.9, outAndBack: 0.25 })).total).toBeGreaterThan(
      loop.total,
    );
    expect(scoreLoop(metrics({ greenShare: 0.8, outAndBack: 0.25 })).total).toBeLessThan(
      loop.total,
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
    const s = scoreLoop(metrics({ greenShare: 0.7, outAndBack: 0.1, recentOverlap: 0.2 }));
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
    expect(a!.metrics.outAndBack).toBeLessThan(0.01);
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
      const m = metrics({ distanceMeters: 2880 });
      return { candidate, metrics: m, score: { ...scoreLoop(m), total: 1 - i * 0.1 } };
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
      const m = metrics({ distanceMeters: 2880 });
      return { candidate, metrics: m, score: { ...scoreLoop(m), total: 1 - i * 0.1 } };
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
      outAndBackPicks: 0,
    });
    expect(counts).toEqual({
      candidates: 2,
      inWindow: 2,
      duplicates: 1,
      outAndBack: 0,
      belowBar: 0,
      outAndBackPicks: 0,
    });
  });

  it('hides mostly out-and-back loops and shows fewer (quality bar)', () => {
    const loops = [
      scored(1, 0.9, { outAndBack: MOSTLY_OUT_AND_BACK }),
      scored(2, 0.5, { outAndBack: 0.3 }),
      scored(3, 0.4, { outAndBack: 0.05 }),
      scored(4, 0.3, { outAndBack: 0.4, distanceMeters: 5000 }), // out of window: not counted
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
    const loops = [scored(1, 0.9, { greenShare: 0.02 }), scored(2, 0.5, { outAndBack: 0.35 })];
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
      { candidate: best, metrics: good, score: { ...scoreLoop(good), total: 1 } },
      { candidate: nearCopy, metrics: good, score: { ...scoreLoop(good), total: 0.9 } },
      scored(3, 0.5, { greenShare: 0.03 }),
      scored(4, 0.4, { greenShare: 0.0 }),
    ];
    const { picks, shortfall } = pickBest(loops);
    expect(picks).toHaveLength(1);
    expect(shortfall).toMatchObject({ reason: 'below_quality_bar', belowBar: 2, duplicates: 1 });
  });

  it('can turn the quality bar off for spike comparisons', () => {
    const loops = [scored(1, 0.9, { outAndBack: 0.3 }), scored(2, 0.5, { greenShare: 0.05 })];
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
      const m = metrics({ distanceMeters: 2880 });
      return { candidate, metrics: m, score: { ...scoreLoop(m), total: 1 - i * 0.1 } };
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
