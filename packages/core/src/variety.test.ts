import { describe, expect, it } from 'vitest';
import type { LoopCandidate } from './api';
import { lineLengthMeters, prepareAreas } from './geometry';
import { encodePolyline, loopId } from './polyline';
import { pickBest, scoreCandidates } from './scoring';
import { lineM, rect } from './test-helpers';
import {
  candidateLoopId,
  excludeShown,
  favouriteMatcher,
  recentTracks,
  RECENT_WALK_DAYS,
} from './variety';
import type { TrackPoint } from './walk';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 27, 8);
const TARGET = 2880;
const park = prepareAreas([rect(0, 0, 600, 1300)]);

function rectLoop(seed: number, x0: number, y0: number, x1: number, y1: number): LoopCandidate {
  const coordinates = lineM([x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]);
  const length = lineLengthMeters(coordinates);
  return { seed, distanceMeters: length, durationSeconds: length / 1.2, coordinates };
}

function walkOf(candidate: LoopCandidate, startedAt: number) {
  const track: TrackPoint[] = candidate.coordinates.map(([lng, lat], i) => ({
    lng,
    lat,
    t: startedAt + i * 1000,
    accuracy: 5,
  }));
  return { startedAt, track };
}

// Two loops of the same shape and green share, side by side 40 m apart.
const walked = rectLoop(1, 20, 20, 280, 1200);
const fresh = rectLoop(2, 320, 20, 580, 1200);

describe('recentTracks', () => {
  it('keeps walks from the last 7 days and drops older ones', () => {
    const tracks = recentTracks(
      [
        walkOf(walked, NOW - 6.9 * DAY),
        walkOf(fresh, NOW - 7.1 * DAY),
        { startedAt: NOW - DAY, track: [] },
      ],
      NOW,
    );
    expect(RECENT_WALK_DAYS).toBe(7);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]![0]).toEqual(walked.coordinates[0]);
  });

  it('ignores walks dated in the future (a wrong clock)', () => {
    expect(recentTracks([walkOf(walked, NOW + DAY)], NOW)).toEqual([]);
  });
});

describe('variety penalty', () => {
  it('ranks a loop walked in the last 7 days below an equal fresh loop', () => {
    const recent = recentTracks([walkOf(walked, NOW - 2 * DAY)], NOW);
    const scored = scoreCandidates([walked, fresh], {
      targetMeters: TARGET,
      green: park,
      recentTracks: recent,
    });
    const [w, f] = scored;
    expect(w!.metrics.greenShare).toBeCloseTo(f!.metrics.greenShare, 2);
    expect(w!.score.parts.variety).toBeLessThan(-0.25);
    expect(f!.score.parts.variety).toBe(0);
    expect(pickBest(scored, 2).picks.map((p) => p.candidate.seed)).toEqual([2, 1]);
  });

  it('has no effect once the walk is more than 7 days old', () => {
    const recent = recentTracks([walkOf(walked, NOW - 8 * DAY)], NOW);
    const [w, f] = scoreCandidates([walked, fresh], {
      targetMeters: TARGET,
      green: park,
      recentTracks: recent,
    });
    expect(w!.score.parts.variety).toBe(0);
    expect(w!.score.total).toBeCloseTo(f!.score.total, 2);
  });

  it('waives the penalty for a favourite, matched by loop id', () => {
    const recent = recentTracks([walkOf(walked, NOW - DAY)], NOW);
    const isFavourite = favouriteMatcher([candidateLoopId(walked)]);
    const [w] = scoreCandidates([walked], {
      targetMeters: TARGET,
      green: park,
      recentTracks: recent,
      isFavourite,
    });
    expect(w!.metrics.isFavourite).toBe(true);
    expect(w!.score.parts.variety).toBe(0);
    expect(favouriteMatcher([])(walked)).toBe(false);
  });

  it('uses the same id the loop is saved under', () => {
    expect(candidateLoopId(walked)).toBe(loopId(encodePolyline(walked.coordinates)));
  });
});

describe('excludeShown', () => {
  const scored = scoreCandidates([walked, fresh], { targetMeters: TARGET, green: park });

  it('drops a candidate already shown, by id', () => {
    const { kept, repeats } = excludeShown(scored, [
      { id: candidateLoopId(walked), line: lineM([5000, 5000], [5100, 5000]) },
    ]);
    expect(kept.map((l) => l.candidate.seed)).toEqual([2]);
    expect(repeats.map((l) => l.candidate.seed)).toEqual([1]);
  });

  it('drops a near-copy under a new seed (shares > 60% of its length)', () => {
    const nudged = rectLoop(9, 25, 22, 283, 1203);
    const [n] = scoreCandidates([nudged], { targetMeters: TARGET, green: park });
    const { kept } = excludeShown([n!, scored[1]!], [{ id: 'l_other', line: walked.coordinates }]);
    expect(kept.map((l) => l.candidate.seed)).toEqual([2]);
  });

  it('keeps everything when nothing has been shown', () => {
    expect(excludeShown(scored, []).kept).toHaveLength(2);
  });
});
