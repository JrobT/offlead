import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LoopCandidate } from './api';
import type { Line, Position } from './geo';
import { distanceMeters, lineLengthMeters, outAndBackRatio, prepareAreas } from './geometry';
import {
  DETOUR_MAX_M,
  findDetours,
  findSpurs,
  loopShape,
  remapWayKinds,
  retracedShare,
  selfTouches,
  SPUR_DEFAULTS,
  SPUR_MAX_RETURN_M,
  STEM_ALLOWANCE_M,
  trimExcursions,
  trimSpurs,
  wayKindShares,
} from './shape';
import { lineM, m, rect, rng } from './test-helpers';

/** Loops routed on real London streets and paths (T4 fixtures). */
const fixtureLoops = JSON.parse(
  readFileSync(new URL('../test-fixtures/loops.json', import.meta.url), 'utf8'),
) as Record<'greenwichStreets' | 'claphamCommon', { coordinates: Line }>;
const clapham = fixtureLoops.claphamCommon.coordinates;
const greenwich = fixtureLoops.greenwichStreets.coordinates;

/** Position in metres relative to `origin` (for checking where things are). */
function toM(p: Position, origin: Position = m(0, 0)): [number, number] {
  const kx = 111_195 * Math.cos((origin[1] * Math.PI) / 180);
  return [(p[0] - origin[0]) * kx, (p[1] - origin[1]) * 111_195];
}

/** The same line with a vertex added halfway along every segment. */
function densify(line: Line): Line {
  return line.flatMap((p, i) => {
    const next = line[i + 1];
    return next ? [p, [(p[0] + next[0]) / 2, (p[1] + next[1]) / 2] as Position] : [p];
  });
}

/** A line through `corners` (metres) with a vertex every `spacing` metres. */
function resampled(corners: [number, number][], spacing: number, jitter?: () => number): Line {
  const pts: [number, number][] = [];
  for (let c = 0; c + 1 < corners.length; c++) {
    const [ax, ay] = corners[c]!;
    const [bx, by] = corners[c + 1]!;
    const len = Math.hypot(bx - ax, by - ay);
    // Unit normal, for sideways jitter.
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    for (let s = 0; s < len; s += spacing) {
      const j = jitter?.() ?? 0;
      pts.push([ax + ((bx - ax) * s) / len + nx * j, ay + ((by - ay) * s) / len + ny * j]);
    }
  }
  pts.push(corners[corners.length - 1]!);
  return lineM(...pts);
}

/** A lap of a 400 m square, then a second lap `offset` m outside it with ±2 m jitter every 10 m. */
function offsetLaps(offset: number, seed: number): Line {
  const random = rng(seed);
  const d = offset;
  const first = lineM([0, 0], [400, 0], [400, 400], [0, 400], [0, 0]);
  const second = resampled(
    [
      [-d, -d],
      [400 + d, -d],
      [400 + d, 400 + d],
      [-d, 400 + d],
      [-d, -d],
    ],
    10,
    () => (random() * 2 - 1) * 2,
  );
  return [...first, ...second, m(0, 0)];
}

/** A 2.4 km loop whose second half crosses its first leg once, mid-segment, at (300, 0). */
function crossingLoop(spacing: number): Line {
  return resampled(
    [
      [0, 0],
      [600, 0],
      [600, 300],
      [300, 300],
      [300, -300],
      [0, -300],
      [0, 0],
    ],
    spacing,
  );
}

// Hand-made shapes (metres east/north of a Clapham origin).
/** Two 150 m diamonds meeting at (0, 0); the second pass crosses the first there. */
const figureEight = lineM(
  [0, -300],
  [150, -150],
  [0, 0],
  [-150, 150],
  [0, 300],
  [150, 150],
  [0, 0],
  [-150, -150],
  [0, -300],
);
/** 300 m of stem, a 400 m lap, and back down the stem: 1,000 m. */
const lollipop = lineM(
  [0, 0],
  [300, 0],
  [300, -50],
  [400, -50],
  [400, 50],
  [300, 50],
  [300, 0],
  [0, 0],
);
/** A 600 m square with a 150 m dead end off its east side (300 m in and out). */
const withSpur = lineM(
  [0, 0],
  [600, 0],
  [600, 300],
  [750, 300],
  [600, 300],
  [600, 600],
  [0, 600],
  [0, 0],
);
/** Up one pavement and back down the other, 14 m apart. */
const oppositePavements = lineM([0, 0], [500, 0], [500, 14], [0, 14], [0, 0]);
/**
 * A loop through a crossroads at (0, 0) twice: first south to east, later
 * north to west. The passes share only the junction vertex; neither crosses
 * the other, so a strict intersection test sees nothing.
 */
const junctionFold = lineM(
  [0, -300],
  [0, 0],
  [300, 0],
  [300, 300],
  [0, 300],
  [0, 0],
  [-300, 0],
  [-300, -300],
  [0, -300],
);

describe('loopShape: retraced share, stem and self-touches', () => {
  it('a plain loop retraces nothing and never touches itself', () => {
    const square = lineM([0, 0], [250, 0], [250, 250], [0, 250], [0, 0]);
    const shape = loopShape(square);
    expect(shape.lengthMeters).toBeCloseTo(1000, 0);
    expect(shape.retracedShare).toBe(0);
    expect(shape.selfTouches).toBe(0);
    // The finish meets the start at a right angle: a few metres of "stem".
    expect(shape.stemMeters).toBeLessThanOrEqual(10);
  });

  it('a figure of eight touches itself once, at the centre', () => {
    const shape = loopShape(figureEight);
    expect(shape.selfTouches).toBe(1);
    const [x, y] = toM(shape.touches[0]!.at);
    expect(Math.hypot(x, y)).toBeLessThan(5);
    // Only the ~16 m within 8 m either side of the crossing is retraced.
    expect(shape.retracedShare * shape.lengthMeters).toBeGreaterThan(10);
    expect(shape.retracedShare * shape.lengthMeters).toBeLessThan(25);
    // The opposite-direction measure can't see a crossing at all.
    expect(outAndBackRatio(figureEight)).toBe(0);
  });

  it('a lollipop reports its stem, and only the stem beyond 120 m counts as retraced', () => {
    const shape = loopShape(lollipop);
    // 300 m of stem plus the last metres into the junction.
    expect(shape.stemMeters).toBeGreaterThan(300);
    expect(shape.stemMeters).toBeLessThan(320);
    expect(STEM_ALLOWANCE_M).toBe(120);
    // About 300 − 120 m (less the ~25 m at the junction end that isn't 60 m on).
    expect(shape.retracedShare).toBeGreaterThan(0.16);
    expect(shape.retracedShare).toBeLessThan(0.21);
    // The stem is the start and finish, not the loop touching itself.
    expect(shape.selfTouches).toBe(0);
    // Without the allowance the whole stem counts.
    expect(retracedShare(lollipop, { stemAllowanceMeters: 0 })).toBeGreaterThan(0.27);
  });

  it('makes the first 120 m of stem free, and charges only what is beyond (decision 42 threshold)', () => {
    // Lollipops with a 400 m lap and a stem of S m of street. The measured
    // stem runs ~8 m into the junction, so streets up to ~112 m cost nothing
    // and a longer stem is charged for (stem − 120 m), its way back only.
    const lolly = (S: number) =>
      lineM([0, 0], [S, 0], [S, -50], [S + 100, -50], [S + 100, 50], [S, 50], [S, 0], [0, 0]);
    for (const S of [60, 100]) {
      const shape = loopShape(lolly(S));
      expect(shape.stemMeters).toBeCloseTo(S + 8, -1);
      expect(shape.retracedShare).toBe(0);
      expect(shape.selfTouches).toBe(0);
    }
    for (const S of [200, 300]) {
      const shape = loopShape(lolly(S));
      const charged = shape.retracedShare * shape.lengthMeters;
      expect(charged).toBeCloseTo(shape.stemMeters - STEM_ALLOWANCE_M, -1);
      expect(shape.selfTouches).toBe(0);
    }
  });

  it('counts a pass running alongside an earlier one as one touch, at any offset near the radius', () => {
    // The reviewer's case: a second lap ~8.5 m outside the first with ±2 m
    // jitter flickered in and out of the 8 m radius and gave 24 touches.
    for (const offset of [5, 7, 8.5, 10]) {
      for (const seed of [1, 2, 3, 4, 5]) {
        expect(loopShape(offsetLaps(offset, seed)).selfTouches).toBe(1);
      }
    }
  });

  it('counts a single crossing once, however densely the line is drawn', () => {
    for (const spacing of [5, 37, 50]) {
      const shape = loopShape(crossingLoop(spacing));
      expect(shape.selfTouches).toBe(1);
      const [x, y] = toM(shape.touches[0]!.at);
      expect(Math.hypot(x - 300, y)).toBeLessThan(6);
    }
  });

  it('does not count opposite pavements 14 m apart, but does count a return 6 m away', () => {
    expect(retracedShare(oppositePavements)).toBe(0);
    expect(selfTouches(oppositePavements)).toBe(0);
    const sameWay = lineM([0, 0], [500, 0], [500, 6], [0, 6], [0, 0]);
    const shape = loopShape(sameWay);
    // The whole way back is stem: a pure out-and-back, less the allowance.
    expect(shape.stemMeters).toBeGreaterThan(490);
    expect(shape.retracedShare).toBeGreaterThan(0.33);
  });

  it('counts a fold at a junction the loop passes through twice (shared vertex)', () => {
    const shape = loopShape(junctionFold);
    expect(shape.selfTouches).toBe(1);
    const [x, y] = toM(shape.touches[0]!.at, m(0, 0));
    expect(Math.hypot(x, y)).toBeLessThan(5);
    expect(shape.retracedShare).toBeGreaterThan(0);
    expect(shape.retracedShare).toBeLessThan(0.015);
  });

  it('counts retracing in any direction, including a second lap the same way', () => {
    const lap: [number, number][] = [
      [0, 0],
      [200, 0],
      [200, 200],
      [0, 200],
      [0, 0],
    ];
    const twoLaps = lineM(...lap, ...lap.slice(1));
    expect(outAndBackRatio(twoLaps)).toBeLessThan(0.01);
    expect(retracedShare(twoLaps)).toBeCloseTo(0.5, 2);
    expect(selfTouches(twoLaps)).toBe(1);
  });

  it('counts a pure out-and-back as ≈ 0.5 less the stem allowance', () => {
    const outAndBack = lineM([0, 0], [500, 0], [0, 0]);
    const shape = loopShape(outAndBack);
    expect(shape.stemMeters).toBeCloseTo(500, -1);
    // 1,000 m: the way back from ~26 m past the turn, less the free 120 m.
    expect(shape.retracedShare).toBeCloseTo((500 - 26 - 120) / 1000, 1);
    expect(shape.selfTouches).toBe(0);
  });

  it('counts separate places separately', () => {
    // A 3.8 km loop that crosses its first street twice, then walks back up
    // part of its third street.
    const comb = lineM(
      [0, 0],
      [0, 600],
      [200, 600],
      [200, 300],
      [-200, 300],
      [-200, 450],
      [200, 450],
      [200, 700],
      [-300, 700],
      [-300, 0],
      [0, 0],
    );
    const shape = loopShape(comb);
    // Crossings of the x = 0 street at y = 300 and y = 450, and the walk back
    // up x = 200 from y = 450 to 600 (one place, however long).
    expect(shape.selfTouches).toBe(3);
    // Positions are the middle of each touch, which starts within 8 m and ends
    // 12 m out (hysteresis), so they sit a few metres off the crossing.
    const at = shape.touches.map((t) => toM(t.at).map(Math.round));
    expect(Math.abs(at[0]![0]!)).toBeLessThan(6);
    expect(at[0]![1]).toBe(300);
    expect(Math.abs(at[1]![0]!)).toBeLessThan(6);
    expect(at[1]![1]).toBe(450);
    expect(at[2]![0]).toBe(200);
    expect(at[2]![1]).toBeGreaterThan(450);
    expect(at[2]![1]).toBeLessThan(610);
    // 150 m walked back up, plus ~8 m round each end of the crossings.
    expect(shape.retracedShare * shape.lengthMeters).toBeGreaterThan(180);
    expect(shape.retracedShare * shape.lengthMeters).toBeLessThan(210);
  });

  it('is 0 for degenerate lines', () => {
    expect(loopShape([]).retracedShare).toBe(0);
    expect(loopShape([m(0, 0)]).selfTouches).toBe(0);
    expect(loopShape([m(0, 0), m(0, 0), m(0, 0)]).lengthMeters).toBe(0);
    expect(retracedShare(lineM([0, 0], [100, 0]))).toBe(0);
  });

  it('takes a custom radius', () => {
    expect(retracedShare(oppositePavements, { radiusMeters: 15 })).toBeGreaterThan(0.3);
  });

  it('runs in linear time on a long loop', () => {
    // A 20 km zig-zag loop with 2,000 vertices: an O(n²) scan would be slow.
    const points: [number, number][] = [];
    for (let i = 0; i < 1000; i++) points.push([i * 10, i % 2 ? 40 : 0]);
    for (let i = 999; i >= 0; i--) points.push([i * 10, 400 + (i % 2 ? 40 : 0)]);
    points.push([0, 0]);
    const line = lineM(...points);
    const t0 = performance.now();
    const shape = loopShape(line);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(shape.lengthMeters).toBeGreaterThan(20_000);
    expect(shape.retracedShare).toBe(0);
  });
});

describe('loopShape on London fixture loops', () => {
  it('finds the Clapham loop folding back where it goes in and out of a dead end', () => {
    const shape = loopShape(clapham);
    // The loop goes 116 m into a dead end off the common and back.
    expect(shape.retracedShare).toBeGreaterThan(0.04);
    expect(shape.retracedShare).toBeLessThan(0.09);
    expect(shape.selfTouches).toBe(1);
  });

  it('finds no retrace on the Greenwich street loop beyond its stem', () => {
    const shape = loopShape(greenwich);
    expect(shape.retracedShare).toBe(0);
    expect(shape.selfTouches).toBe(0);
    // ORS-style loops leave and come home the same few metres of street.
    expect(shape.stemMeters).toBeGreaterThan(0);
    expect(shape.stemMeters).toBeLessThan(STEM_ALLOWANCE_M);
  });

  it('does not depend on direction or vertex density', () => {
    for (const line of [clapham, greenwich, figureEight, lollipop, junctionFold]) {
      const shape = loopShape(line);
      const reversed = loopShape([...line].reverse());
      const dense = loopShape(densify(line));
      expect(reversed.selfTouches).toBe(shape.selfTouches);
      expect(reversed.stemMeters).toBeCloseTo(shape.stemMeters, -1);
      expect(Math.abs(reversed.retracedShare - shape.retracedShare)).toBeLessThan(0.02);
      expect(dense.selfTouches).toBe(shape.selfTouches);
      expect(Math.abs(dense.retracedShare - shape.retracedShare)).toBeLessThan(0.01);
    }
  });
});

describe('findSpurs and trimSpurs', () => {
  it('finds and cuts a 150 m dead end (300 m in and out)', () => {
    const spurs = findSpurs(withSpur);
    expect(spurs).toHaveLength(1);
    const spur = spurs[0]!;
    expect(toM(spur.tip)[0]).toBeCloseTo(750, 0);
    // Cut at the junction, (600, 300).
    expect(distanceMeters(spur.entry, m(600, 300))).toBeLessThan(1);
    expect(distanceMeters(spur.exit, m(600, 300))).toBeLessThan(1);
    expect(spur.lengthMeters).toBeCloseTo(300, 0);

    const trimmed = trimSpurs(withSpur);
    expect(trimmed.trimmedMeters).toBeCloseTo(300, 0);
    expect(lineLengthMeters(trimmed.line)).toBeCloseTo(2400, 0);
    expect(trimmed.line.some((p) => toM(p)[0] > 601)).toBe(false);
    // The spur's fold is gone with it.
    expect(loopShape(withSpur).selfTouches).toBe(1);
    expect(loopShape(trimmed.line).selfTouches).toBe(0);
    expect(retracedShare(trimmed.line)).toBe(0);
  });

  it('cuts a spur that leaves the main route at an angle, at the junction', () => {
    // East along y = 0, a 100 m dead end north at x = 300, then on east.
    const line = lineM(
      [0, 0],
      [300, 0],
      [300, 100],
      [300, 0],
      [600, 0],
      [600, 300],
      [0, 300],
      [0, 0],
    );
    const [spur] = findSpurs(line);
    expect(spur).toBeDefined();
    expect(distanceMeters(spur!.entry, m(300, 0))).toBeLessThan(2);
    expect(distanceMeters(spur!.exit, m(300, 0))).toBeLessThan(2);
    expect(trimSpurs(line).trimmedMeters).toBeCloseTo(200, -1);
  });

  it('keeps the start when the walk sets off up a dead end and comes back past the door', () => {
    const line = lineM([0, 0], [-40, 0], [0, 0], [400, 0], [400, 400], [0, 400], [0, 0]);
    const trimmed = trimSpurs(line);
    expect(trimmed.trimmedMeters).toBeCloseTo(80, 0);
    expect(trimmed.line[0]).toEqual(line[0]);
    expect(trimmed.line.some((p) => toM(p)[0] < -1)).toBe(false);
  });

  /** A 600 m square with a dead end `depth` m long off its east side. */
  const deadEnd = (depth: number) =>
    lineM(
      [0, 0],
      [600, 0],
      [600, 300],
      [600 + depth, 300],
      [600, 300],
      [600, 600],
      [0, 600],
      [0, 0],
    );

  it('cuts dead ends up to SPUR_MAX_RETURN_M (600 m) in and out, and the limit is a parameter', () => {
    expect(SPUR_MAX_RETURN_M).toBe(600);
    expect(SPUR_DEFAULTS.maxReturnTripMeters).toBe(SPUR_MAX_RETURN_M);
    expect(SPUR_DEFAULTS.radiusMeters).toBe(14);
    // 290 m deep: 580 m in and out.
    expect(trimSpurs(deadEnd(290)).trimmedMeters).toBeCloseTo(580, -1);
    expect(findSpurs(deadEnd(290), { maxReturnTripMeters: 400 })).toEqual([]);
  });

  it('cuts a cul-de-sac that ends in a turning circle', () => {
    // East along y = 0, 150 m north up a cul-de-sac at x = 300, once round a
    // 9 m-radius turning circle, back down, then round the block. No vertex
    // turns sharply: the heading reverses over the circle.
    const circle: [number, number][] = [];
    for (let deg = 0; deg <= 360; deg += 15) {
      const a = ((deg - 90) * Math.PI) / 180; // start at the circle's bottom
      circle.push([300 + 9 * Math.cos(a), 159 + 9 * Math.sin(a)]);
    }
    const line = lineM(
      [0, 0],
      [300, 0],
      [300, 150],
      ...circle,
      [300, 150],
      [300, 0],
      [600, 0],
      [600, 400],
      [0, 400],
      [0, 0],
    );
    const spurs = findSpurs(line);
    expect(spurs).toHaveLength(1);
    expect(distanceMeters(spurs[0]!.entry, m(300, 0))).toBeLessThan(2);
    expect(distanceMeters(spurs[0]!.exit, m(300, 0))).toBeLessThan(2);
    const trimmed = trimSpurs(line);
    // 150 m up, 2π × 9 ≈ 57 m round, 150 m down.
    expect(trimmed.trimmedMeters).toBeCloseTo(357, -1);
    expect(trimmed.line.some((p) => toM(p)[1] > 1 && toM(p)[1] < 399)).toBe(false);
  });

  it('does not take a switchback onto a parallel path 20 m away for a turning circle', () => {
    // Up one path, round a hairpin, back down another 20 m to the side.
    const switchback = lineM(
      [0, 0],
      [300, 0],
      [300, 400],
      [320, 400],
      [320, 0],
      [600, 0],
      [600, -300],
      [0, -300],
      [0, 0],
    );
    expect(findSpurs(switchback)).toEqual([]);
  });

  it('leaves alone longer dead ends, the stem, a whole out-and-back and plain loops', () => {
    // 400 m deep: 800 m in and out is more than a spur; retrace scores it.
    const longSpur = deadEnd(400);
    expect(findSpurs(longSpur)).toEqual([]);
    expect(retracedShare(longSpur)).toBeGreaterThan(0.08);
    expect(findSpurs(lollipop)).toEqual([]);
    expect(findSpurs(lineM([0, 0], [150, 0], [0, 0]))).toEqual([]);
    expect(findSpurs(figureEight)).toEqual([]);
    expect(findSpurs(junctionFold)).toEqual([]);
    expect(findSpurs(oppositePavements)).toEqual([]);
  });

  it('ignores stubs under 15 m and sharp V turns where two paths meet', () => {
    const stub = lineM(
      [0, 0],
      [300, 0],
      [300, 10],
      [300, 0],
      [600, 0],
      [600, 300],
      [0, 300],
      [0, 0],
    );
    expect(findSpurs(stub)).toEqual([]);
    // A 40° hairpin onto a different path: the legs are 14 m apart within
    // ~20 m of the tip, too shallow to cut. (A 20° one stays within 14 m for
    // ~40 m, which is a stub: see "spur radius 14 m" below.)
    const a = 40 * (Math.PI / 180);
    const v = lineM(
      [0, 0],
      [300, 0],
      [300 - 200 * Math.cos(a), 200 * Math.sin(a)],
      [-100, 300],
      [0, 0],
    );
    expect(findSpurs(v)).toEqual([]);
  });

  it('cuts a spur off a spur over a second round', () => {
    // A 120 m dead end with a 40 m branch halfway up it.
    const line = lineM(
      [0, 0],
      [300, 0],
      [300, 60],
      [340, 60],
      [300, 60],
      [300, 120],
      [300, 0],
      [600, 0],
      [600, 300],
      [0, 300],
      [0, 0],
    );
    const trimmed = trimSpurs(line);
    expect(trimmed.spurs).toHaveLength(2);
    expect(trimmed.trimmedMeters).toBeCloseTo(80 + 240, -1);
    expect(lineLengthMeters(trimmed.line)).toBeCloseTo(1800, -1);
  });

  it('trims the Clapham fixture loop’s dead end, and trimming twice changes nothing', () => {
    const trimmed = trimSpurs(clapham);
    // A 34 m stub near the start (vertices 3–6, found since the radius went
    // from 8 m to 14 m: the way back runs along the other side of the path),
    // the 116 m dead end (vertices 9–23 retrace each other exactly), and a
    // 20 m zig-zag where tile geometry doubles back on itself.
    expect(trimmed.spurs.map((s) => Math.round(s.lengthMeters / 10) * 10)).toEqual([30, 230, 40]);
    expect(distanceMeters(trimmed.spurs[1]!.tip, clapham[16]!)).toBeLessThan(1);
    expect(loopShape(trimmed.line).retracedShare).toBeLessThan(0.01);
    expect(trimSpurs(trimmed.line).trimmedMeters).toBe(0);
    expect(trimSpurs(greenwich).trimmedMeters).toBe(0);
  });

  it('maps each trimmed vertex back to where it came from', () => {
    const trimmed = trimSpurs(withSpur);
    // Vertices 0, 1, the junction (where the way out, vertex 4, leaves), 5, 6, 7.
    expect(trimmed.sourceIndex).toEqual([0, 1, 4, 5, 6, 7]);
    trimmed.line.forEach((p, i) => {
      const u = trimmed.sourceIndex[i]!;
      const k = Math.floor(u);
      const a = withSpur[k]!;
      const b = withSpur[Math.min(k + 1, withSpur.length - 1)]!;
      const f = u - k;
      const expected: Position = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      expect(distanceMeters(p, expected)).toBeLessThan(0.01);
    });
  });
});

describe('way kinds', () => {
  // A 400 × 400 m park; the 2,400 m loop is 400 m of path through it, 400 m
  // of path outside it, 1,200 m of road and 400 m of something else.
  const park = prepareAreas([rect(0, 0, 400, 400)]);
  const coordinates = lineM([0, 200], [400, 200], [800, 200], [800, -200], [0, -200], [0, 200]);
  const candidate: LoopCandidate = {
    seed: 1,
    distanceMeters: 2000,
    durationSeconds: 1440,
    coordinates,
    wayKinds: [
      [0, 2, 'path'],
      [2, 4, 'road'],
      [4, 5, 'other'],
    ],
  };

  it('splits the length into road, path, park path and other', () => {
    const shares = wayKindShares(candidate, park)!;
    expect(shares.path).toBeCloseTo(800 / 2400, 3);
    expect(shares.road).toBeCloseTo(1200 / 2400, 3);
    expect(shares.other).toBeCloseTo(400 / 2400, 3);
    // The path's first 400 m is in the park.
    expect(shares.parkPath).toBeCloseTo(400 / 2400, 3);
    // Plain polygons work too.
    expect(wayKindShares(candidate, [rect(0, 0, 400, 400)])!.parkPath).toBeCloseTo(
      shares.parkPath,
      9,
    );
  });

  it('does not count the pavement beside a park as a park path', () => {
    // A footway 2 m outside the park's south edge, then round the block.
    const pavement: LoopCandidate = {
      ...candidate,
      coordinates: lineM([0, -2], [400, -2], [400, -200], [0, -200], [0, -2]),
      wayKinds: [
        [0, 1, 'path'],
        [1, 4, 'road'],
      ],
    };
    expect(wayKindShares(pavement, park)!.parkPath).toBe(0);
    // greenShare's usual edge tolerance would credit it (opt-in only).
    expect(wayKindShares(pavement, park, { edgeToleranceMeters: 4 })!.parkPath).toBeCloseTo(
      400 / 1200,
      2,
    );
  });

  it('counts stretches the router left out as other, and never counts one twice', () => {
    const wayKinds: LoopCandidate['wayKinds'] = [
      [0, 1, 'path'],
      [0, 1, 'path'],
      [3, 99, 'other'],
    ];
    const shares = wayKindShares({ coordinates, wayKinds }, park)!;
    expect(shares.path).toBeCloseTo(400 / 2400, 3);
    expect(shares.road).toBe(0);
    expect(shares.other).toBeCloseTo(2000 / 2400, 3);
  });

  it('is undefined without way kinds', () => {
    expect(wayKindShares({ coordinates }, park)).toBeUndefined();
    expect(wayKindShares({ coordinates, wayKinds: [] }, park)).toBeUndefined();
  });

  it('re-indexes way kinds onto a trimmed line', () => {
    // The spur (vertices 2–4) is a path; the rest alternates road and path.
    const kinds: [number, number, 'path' | 'road'][] = [
      [0, 2, 'road'],
      [2, 4, 'path'],
      [4, 5, 'road'],
      [5, 7, 'path'],
    ];
    const trimmed = trimSpurs(withSpur);
    // Trimmed: (0,0) (600,0) (600,300) (600,600) (0,600) (0,0); the junction
    // leaves along the original road, not the spur's path.
    expect(trimmed.line).toHaveLength(6);
    expect(remapWayKinds(kinds, trimmed.sourceIndex)).toEqual([
      [0, 3, 'road'],
      [3, 5, 'path'],
    ]);
  });
});

describe('spur radius 14 m (opposite pavements)', () => {
  /**
   * A 500 m square with a tail off its east side: 100 m down a street on one
   * pavement, across, and back on the opposite pavement `width` m away.
   */
  const squareWithTail = (width: number): Line =>
    lineM(
      [0, 0],
      [500, 0],
      [500, 250],
      [600, 250],
      [600, 250 + width],
      [500, 250 + width],
      [500, 500],
      [0, 500],
      [0, 0],
    );

  it('cuts a tail that comes back on the opposite pavement, 13 m away', () => {
    const tail = squareWithTail(13);
    const trimmed = trimSpurs(tail);
    expect(trimmed.spurs).toHaveLength(1);
    // About 200 m walked, net of the 13 m join.
    expect(trimmed.trimmedMeters).toBeGreaterThan(150);
    expect(trimmed.trimmedMeters).toBeLessThan(215);
    // The far end of the tail, (600, 250), is gone.
    expect(trimmed.line.some((p) => toM(p)[0] > 560)).toBe(false);
    // The old 8 m radius let it through.
    expect(trimSpurs(tail, { radiusMeters: 8 }).spurs).toHaveLength(0);
  });

  it('leaves two genuine paths 20 m apart alone', () => {
    const parallel = lineM(
      [0, 0],
      [500, 0],
      [500, 250],
      [700, 250],
      [700, 270],
      [500, 270],
      [500, 500],
      [0, 500],
      [0, 0],
    );
    expect(trimSpurs(parallel).spurs).toHaveLength(0);
    expect(trimSpurs(squareWithTail(20)).spurs).toHaveLength(0);
  });

  it('now cuts a narrow hairpin whose legs stay within 14 m for ~40 m', () => {
    // 20° between the legs: they are 14 m apart 40 m from the tip.
    const a = 20 * (Math.PI / 180);
    const hairpin = lineM(
      [0, 0],
      [300, 0],
      [300 - 200 * Math.cos(a), 200 * Math.sin(a)],
      [-100, 300],
      [0, 0],
    );
    expect(findSpurs(hairpin, { radiusMeters: 8 })).toEqual([]);
    expect(findSpurs(hairpin).length).toBeGreaterThan(0);
  });
});

describe('findDetours and trimExcursions (C8: short closed detours)', () => {
  /**
   * A 600 × 500 m loop whose first side has a little loop of its own: east
   * along y = 0 through X = (300, 0), on to (300 + w, 0), north, back west,
   * and south across X again, then on east. The sub-loop is 4w long.
   */
  const withDetour = (w: number): Line =>
    lineM(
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
    );
  const plain = lineM([0, 0], [600, 0], [600, 500], [0, 500], [0, 0]);

  it('finds a 180 m sub-loop and joins the two passes at the crossing', () => {
    const line = withDetour(45);
    expect(loopShape(line).selfTouches).toBe(1);
    const detours = findDetours(line);
    expect(detours).toHaveLength(1);
    const detour = detours[0]!;
    // Cut where the loop crosses itself, (300, 0).
    expect(distanceMeters(detour.entry, m(300, 0))).toBeLessThan(4);
    expect(distanceMeters(detour.exit, m(300, 0))).toBeLessThan(4);
    expect(detour.lengthMeters).toBeGreaterThan(170);
    expect(detour.lengthMeters).toBeLessThan(190);
    // The tip is the far corner of the sub-loop.
    const [tx, ty] = toM(detour.tip);
    expect(tx).toBeGreaterThan(335);
    expect(ty).toBeGreaterThan(40);
  });

  it('cuts it out like a spur: the sub-loop and its self-touch are gone, the rest stays', () => {
    const line = withDetour(45);
    const trimmed = trimExcursions(line);
    expect(trimmed.spurs).toHaveLength(0);
    expect(trimmed.detours).toHaveLength(1);
    expect(trimmed.detourMeters).toBeCloseTo(180, -1);
    expect(trimmed.trimmedMeters).toBeCloseTo(trimmed.detourMeters, 6);
    expect(lineLengthMeters(trimmed.line)).toBeCloseTo(lineLengthMeters(line) - 180, -1);
    // None of the sub-loop's far side is left; the way on past it is.
    expect(trimmed.line.some((p) => toM(p)[0] > 310 && toM(p)[0] < 590)).toBe(false);
    expect(trimmed.line.some((p) => toM(p)[1] > 100)).toBe(true);
    expect(loopShape(trimmed.line).selfTouches).toBe(0);
    expect(retracedShare(trimmed.line)).toBe(0);
    // Ends where it started.
    expect(distanceMeters(trimmed.line[0]!, line[0]!)).toBe(0);
    expect(distanceMeters(trimmed.line.at(-1)!, line.at(-1)!)).toBe(0);
  });

  it('leaves a sub-loop longer than DETOUR_MAX_M alone (a real lobe)', () => {
    expect(DETOUR_MAX_M).toBe(200);
    const lobe = withDetour(75); // 300 m round
    expect(loopShape(lobe).selfTouches).toBe(1);
    expect(findDetours(lobe)).toEqual([]);
    expect(trimExcursions(lobe).trimmedMeters).toBe(0);
    // The limit is an option.
    expect(findDetours(lobe, { maxDetourMeters: 350 })).toHaveLength(1);
    expect(findDetours(withDetour(45), { maxDetourMeters: 0 })).toEqual([]);
  });

  it('cuts a detour whose second pass then carries on along the first, the same way', () => {
    // East to (315, 0), a 45 m square of path north (180 m round from (270, 0)),
    // then back onto the path at (270, 0) and east over the same 45 m again.
    const line = lineM(
      [0, 0],
      [315, 0],
      [315, 45],
      [270, 45],
      [270, 0],
      [600, 0],
      [600, 500],
      [0, 500],
      [0, 0],
    );
    expect(loopShape(line).selfTouches).toBe(1);
    const trimmed = trimExcursions(line);
    expect(trimmed.detours).toHaveLength(1);
    expect(trimmed.detourMeters).toBeGreaterThan(170);
    expect(trimmed.detourMeters).toBeLessThan(200);
    expect(retracedShare(trimmed.line)).toBe(0);
    expect(loopShape(trimmed.line).selfTouches).toBe(0);
    expect(lineLengthMeters(trimmed.line)).toBeCloseTo(2200, -1);
  });

  it('has nothing to cut where a bypass leaves the path and rejoins without a touch', () => {
    const line = lineM(
      [0, 0],
      [250, 0],
      [250, 60],
      [310, 60],
      [310, 0],
      [600, 0],
      [600, 500],
      [0, 500],
      [0, 0],
    );
    expect(loopShape(line).selfTouches).toBe(0);
    expect(findDetours(line)).toEqual([]);
  });

  /**
   * A 600 × 500 m loop with a lollipop off its first side: a 60 m stem north
   * from (300, 0), a square of path `w` m a side at its end, and the stem
   * back (120 m of stem, 4w of loop).
   */
  const withLollipop = (w: number): Line =>
    lineM(
      [0, 0],
      [300, 0],
      [300, 60],
      [300 + w, 60],
      [300 + w, 60 + w],
      [300, 60 + w],
      [300, 60],
      [300, 0],
      [600, 0],
      [600, 500],
      [0, 500],
      [0, 0],
    );

  it('cuts a short stem and its little loop back to where the stem leaves the route', () => {
    const line = withLollipop(45);
    // Not a dead end the spur finder knows: the loop at its end is 180 m round.
    expect(findSpurs(line)).toEqual([]);
    expect(loopShape(line).selfTouches).toBe(1);
    const [detour] = findDetours(line);
    expect(detour).toBeDefined();
    expect(detour!.kind).toBe('lollipop');
    expect(distanceMeters(detour!.entry, m(300, 0))).toBeLessThan(15);
    expect(distanceMeters(detour!.exit, m(300, 0))).toBeLessThan(15);
    // 60 m in, 180 m round, 60 m out.
    expect(detour!.lengthMeters).toBeGreaterThan(270);
    expect(detour!.lengthMeters).toBeLessThan(310);

    const trimmed = trimExcursions(line);
    expect(trimmed.detours).toHaveLength(1);
    expect(trimmed.spurs).toHaveLength(0);
    expect(lineLengthMeters(trimmed.line)).toBeCloseTo(2200, -1);
    expect(trimmed.line.some((p) => toM(p)[1] > 20 && toM(p)[0] > 250 && toM(p)[0] < 350)).toBe(
      false,
    );
    expect(loopShape(trimmed.line).selfTouches).toBe(0);
    expect(retracedShare(trimmed.line)).toBe(0);
  });

  it('leaves a stem with a loop at its end that is longer than 200 m alone', () => {
    const line = withLollipop(80); // 320 m round
    expect(loopShape(line).selfTouches).toBe(1);
    expect(findDetours(line)).toEqual([]);
    // Nor does a dead end with no loop count: that is a spur.
    expect(findDetours(withSpur)).toEqual([]);
  });

  it('does not treat a dead end (a fold) as a detour', () => {
    // A 150 m dead end: its fold is a self-touch, but it is a spur's job.
    expect(loopShape(withSpur).selfTouches).toBe(1);
    expect(findDetours(withSpur)).toEqual([]);
    const trimmed = trimExcursions(withSpur);
    expect(trimmed.spurs).toHaveLength(1);
    expect(trimmed.detours).toHaveLength(0);
    expect(trimmed.trimmedMeters).toBeCloseTo(trimSpurs(withSpur).trimmedMeters, 6);
  });

  it('leaves a plain loop, and one that crosses itself at the start, alone', () => {
    expect(findDetours(plain)).toEqual([]);
    expect(trimExcursions(plain).line).toEqual(plain);
    // Both passes inside the first 120 m: the start, not a detour.
    const atHome = lineM(
      [0, 0],
      [40, 0],
      [40, 15],
      [20, 15],
      [20, -200],
      [600, -200],
      [600, 500],
      [0, 500],
      [0, 0],
    );
    expect(loopShape(atHome).selfTouches).toBe(0);
    expect(findDetours(atHome)).toEqual([]);
  });

  it('finds spurs first, then a detour that cutting the spur uncovered', () => {
    // The detour sits on the line after a 100 m dead end north of (150, 0).
    const line = lineM(
      [0, 0],
      [150, 0],
      [150, 100],
      [150, 0],
      [300, 0],
      [345, 0],
      [345, 45],
      [300, 45],
      [300, -30],
      [600, -30],
      [600, 500],
      [0, 500],
      [0, 0],
    );
    const trimmed = trimExcursions(line);
    expect(trimmed.spurs).toHaveLength(1);
    expect(trimmed.detours).toHaveLength(1);
    expect(trimmed.spurMeters).toBeCloseTo(200, -1);
    expect(trimmed.detourMeters).toBeCloseTo(180, -1);
    expect(loopShape(trimmed.line).selfTouches).toBe(0);
  });

  it('carries way kinds across a cut detour', () => {
    const line = withDetour(45);
    // Vertices: 0 (0,0), 1 X-ward, 2, 3, 4, 5, 6, 7, 8, 9. Segment i runs i -> i + 1.
    const kinds: [number, number, 'path' | 'road'][] = [
      [0, 2, 'road'],
      [2, 5, 'path'],
      [5, 9, 'road'],
    ];
    const trimmed = trimExcursions(line);
    const remapped = remapWayKinds(kinds, trimmed.sourceIndex);
    // The sub-loop's path stretches are gone. What is left of the path is the 30 m
    // after the crossing, on the way to (300, -30).
    expect(trimmed.line).toHaveLength(9);
    expect(remapped).toEqual([
      [0, 3, 'road'],
      [3, 4, 'path'],
      [4, 8, 'road'],
    ]);
  });

  it('never makes a London fixture loop worse', () => {
    for (const loop of [clapham, greenwich]) {
      const before = loopShape(loop);
      const trimmed = trimExcursions(loop);
      const after = loopShape(trimmed.line);
      expect(after.selfTouches).toBeLessThanOrEqual(before.selfTouches);
      expect(lineLengthMeters(trimmed.line)).toBeLessThanOrEqual(lineLengthMeters(loop) + 1);
      // Everything cut is a short stub or a short detour.
      for (const d of trimmed.detours) expect(d.lengthMeters).toBeLessThanOrEqual(DETOUR_MAX_M);
    }
  });
});
