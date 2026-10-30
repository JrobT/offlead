import type { Feature, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  GREEN_EDGE_MIN_AREA_M2,
  GREEN_EDGE_TOLERANCE_M,
  greenAround,
  greenShare,
  lineLengthMeters,
  nearShare,
  outAndBackRatio,
  overlapWithRecent,
  prepareAreas,
  sharedShare,
} from './geometry';
import { lineM, m, multi, rect, rng, sampledGreenShare } from './test-helpers';

/** Strict membership, for tests about exact geometry. */
const exact = { edgeToleranceMeters: 0 };

describe('lineLengthMeters', () => {
  it('measures a line in metres', () => {
    expect(lineLengthMeters(lineM([0, 0], [300, 0], [300, 400]))).toBeCloseTo(700, 0);
  });

  it('is 0 for fewer than two points', () => {
    expect(lineLengthMeters([])).toBe(0);
    expect(lineLengthMeters([m(0, 0)])).toBe(0);
  });
});

describe('greenShare', () => {
  const park = rect(0, 0, 100, 100);

  it('is 0.5 for a line half inside a square park, even with no vertex inside', () => {
    // Two vertices, both outside: vertex sampling would say 0.
    expect(greenShare(lineM([-100, 50], [200, 50]), [park], exact)).toBeCloseTo(1 / 3, 3);
    expect(greenShare(lineM([-100, 50], [100, 50]), [park], exact)).toBeCloseTo(0.5, 3);
  });

  it('is ≈ 0.5 for a loop half inside a park', () => {
    // A 200 × 60 m loop centred on the park's west edge (x = 0).
    const loop = lineM([-100, 20], [100, 20], [100, 80], [-100, 80], [-100, 20]);
    const bigPark = rect(0, 0, 200, 100);
    // Inside: 100 + 60 + 100 = 260 of 520 m; the edge tolerance adds 4 m at
    // each of the two crossings.
    expect(greenShare(loop, [bigPark], exact)).toBeCloseTo(0.5, 3);
    expect(greenShare(loop, [bigPark])).toBeCloseTo(268 / 520, 3);
  });

  it('is 1 inside, 0 outside, and 0 with no polygons or no length', () => {
    expect(greenShare(lineM([10, 10], [90, 90], [10, 90]), [park])).toBeCloseTo(1, 6);
    expect(greenShare(lineM([200, 0], [300, 100]), [park])).toBe(0);
    expect(greenShare(lineM([10, 10], [90, 90]), [])).toBe(0);
    expect(greenShare([m(10, 10)], [park])).toBe(0);
    expect(greenShare([m(10, 10), m(10, 10)], [park])).toBe(0);
  });

  it('does not count the part of a line that passes through a hole', () => {
    // 300 m park with a 100 m hole in the middle (a pond, say).
    const withHole = rect(0, 0, 300, 100, [[100, 25, 200, 75]]);
    expect(greenShare(lineM([0, 50], [300, 50]), [withHole], exact)).toBeCloseTo(2 / 3, 3);
    // The first and last 4 m inside the pond are within the edge tolerance.
    expect(greenShare(lineM([0, 50], [300, 50]), [withHole])).toBeCloseTo(208 / 300, 3);
    // A line that passes the hole without entering it is all green.
    expect(greenShare(lineM([0, 10], [300, 10]), [withHole])).toBeCloseTo(1, 3);
  });

  it('handles MultiPolygons', () => {
    const two = multi(rect(0, 0, 100, 100), rect(200, 0, 300, 100));
    expect(greenShare(lineM([0, 50], [300, 50]), [two], exact)).toBeCloseTo(2 / 3, 3);
  });

  it('does not double count overlapping polygons', () => {
    // A wood inside a park, and a park split across two tiles that overlap.
    const a = rect(0, 0, 100, 100);
    const b = rect(50, 0, 150, 100);
    const line = lineM([-50, 50], [200, 50]); // 250 m, 150 m inside the union
    expect(greenShare(line, [a, b], exact)).toBeCloseTo(0.6, 3);
    expect(greenShare(line, [a, b, a, b], exact)).toBeCloseTo(0.6, 3);
    // With the tolerance: 4 m more at each end of the union, still no double count.
    expect(greenShare(line, [a, b, a, b])).toBeCloseTo(158 / 250, 3);
    const wood = rect(20, 20, 80, 80);
    expect(greenShare(lineM([-100, 50], [100, 50]), [park, wood], exact)).toBeCloseTo(0.5, 3);
  });

  it('accepts Features and prepared polygons with the same result', () => {
    const feature: Feature<Polygon, { name: string }> = {
      type: 'Feature',
      geometry: park,
      properties: { name: 'Test Common' },
    };
    const line = lineM([-100, 50], [100, 50]);
    expect(greenShare(line, [feature], exact)).toBeCloseTo(0.5, 3);
    expect(greenShare(line, prepareAreas([feature]), exact)).toBeCloseTo(0.5, 3);
    expect(greenShare(line, prepareAreas([feature]))).toBeCloseTo(greenShare(line, [feature]), 9);
  });

  it('splits a long segment that crosses many polygons', () => {
    // Ten 20 × 300 m strips (0.6 ha) 50 m apart, crossed by a single 500 m segment.
    const strips = Array.from({ length: 10 }, (_, i) => rect(i * 50, -150, i * 50 + 20, 150));
    expect(greenShare(lineM([0, 0], [500, 0]), strips, exact)).toBeCloseTo(0.4, 3);
    // 4 m either side of each strip: 28 m of every 50 m (the tolerance is
    // classified in ~1 m steps, hence 2 decimals).
    expect(greenShare(lineM([0, 0], [500, 0]), strips)).toBeCloseTo((10 * 28 - 4) / 500, 2);
  });

  describe('edge tolerance (4 m)', () => {
    // A diamond (a rectangle turned 45°) whose north-west edge runs from
    // (-100, 0) to (100, 200). Points exactly on a diagonal edge can fall
    // either side in floating point, so strict point-in-polygon is unreliable.
    const diamond: Polygon = {
      type: 'Polygon',
      coordinates: [[m(-100, 0), m(0, -100), m(200, 100), m(100, 200), m(-100, 0)]],
    };
    const along = (offset: number) => {
      // Shift the edge line `offset` m outwards (towards the north-west).
      const k = offset / Math.SQRT2;
      return lineM([-100 - k, k], [0 - k, 100 + k], [100 - k, 200 + k]);
    };

    it('counts a path exactly on a diagonal park edge as green', () => {
      expect(GREEN_EDGE_TOLERANCE_M).toBe(4);
      expect(greenShare(lineM([-100, 0], [0, 100], [100, 200]), [diamond])).toBeCloseTo(1, 3);
    });

    it('counts a path 3 m outside the edge, not one 6 m outside', () => {
      expect(greenShare(along(3), [diamond])).toBeCloseTo(1, 2);
      expect(greenShare(along(6), [diamond])).toBeLessThan(0.01);
      expect(greenShare(along(3), [diamond], exact)).toBeLessThan(0.01);
    });

    it('adds at most the tolerance where a line leaves a park', () => {
      // Out of the park's east edge and away: 100 m inside + 4 m.
      expect(greenShare(lineM([0, 50], [200, 50]), [park])).toBeCloseTo(104 / 200, 3);
      // Leaving across the north edge at a shallow angle stays within 4 m for
      // ~32 m (until just past the corner); only that stretch is added.
      const shallow = lineM([20, 95], [220, 115]);
      const expected = sampledGreenShare(shallow, [park], { step: 0.05, tolerance: 4 });
      expect(expected - greenShare(shallow, [park], exact)).toBeGreaterThan(0.15);
      expect(greenShare(shallow, [park])).toBeCloseTo(expected, 2);
    });

    it('applies only to parks, not to small verges beside the road', () => {
      // A 4 × 100 m roadside verge (0.04 ha) with the pavement 2 m away.
      const verge = rect(0, 0, 100, 4);
      const pavement = lineM([0, 6], [100, 6]);
      expect(GREEN_EDGE_MIN_AREA_M2).toBe(5000);
      expect(greenShare(pavement, [verge])).toBe(0);
      // Inside the verge still counts, and the threshold is configurable.
      expect(greenShare(lineM([0, 2], [100, 2]), [verge])).toBeCloseTo(1, 3);
      const anySize = prepareAreas([verge], { edgeToleranceMinAreaM2: 0 });
      expect(greenShare(pavement, anySize)).toBeCloseTo(1, 2);
    });
  });

  it('matches brute-force sampling on random lines over a concave park with holes', () => {
    const random = rng(42);
    // An L-shaped park with two ponds, overlapped by a wood that pokes out.
    const lShape: Polygon = {
      type: 'Polygon',
      coordinates: [
        [m(0, 0), m(400, 0), m(400, 150), m(150, 150), m(150, 400), m(0, 400), m(0, 0)],
        [m(50, 50), m(50, 100), m(100, 100), m(100, 50), m(50, 50)],
        [m(250, 40), m(250, 110), m(330, 110), m(330, 40), m(250, 40)],
      ],
    };
    const areas = [lShape, rect(100, 100, 250, 250)];
    const prepared = prepareAreas(areas);
    for (let trial = 0; trial < 20; trial++) {
      const points: [number, number][] = Array.from({ length: 8 }, () => [
        random() * 600 - 100,
        random() * 600 - 100,
      ]);
      const line = lineM(...points);
      expect(greenShare(line, prepared, exact)).toBeCloseTo(sampledGreenShare(line, areas), 2);
      expect(greenShare(line, prepared)).toBeCloseTo(
        sampledGreenShare(line, areas, { step: 0.25, tolerance: 4 }),
        2,
      );
    }
  });
});

describe('greenAround', () => {
  const centre = (() => {
    const [lng, lat] = m(0, 0);
    return { lat: lat!, lng: lng! };
  })();

  it('is 1 inside a park bigger than the circle and 0 with no green', () => {
    expect(greenAround([rect(-1000, -1000, 1000, 1000)], centre, 500)).toBe(1);
    expect(greenAround([], centre, 500)).toBe(0);
    expect(greenAround([rect(2000, 2000, 2500, 2500)], centre, 500)).toBe(0);
  });

  it('is about half for a park covering the east half of the circle', () => {
    expect(greenAround([rect(0, -1000, 1000, 1000)], centre, 500)).toBeCloseTo(0.5, 1);
  });

  it('is about the area ratio for a small park inside the circle', () => {
    // 200 x 200 m in a circle of radius 400 m: 40,000 / 502,655 = 0.08.
    expect(greenAround([rect(-100, -100, 100, 100)], centre, 400)).toBeCloseTo(0.08, 1);
  });

  it('is 0 for a radius of 0', () => {
    expect(greenAround([rect(-1000, -1000, 1000, 1000)], centre, 0)).toBe(0);
  });
});

describe('outAndBackRatio', () => {
  it('is ≈ 0 for a proper loop', () => {
    const square = lineM([0, 0], [250, 0], [250, 250], [0, 250], [0, 0]);
    expect(outAndBackRatio(square)).toBeLessThan(0.01);
  });

  it('is just under 0.5 for a pure out-and-back', () => {
    // The return leg retraces the outward leg, except within ~25 m of each
    // end (closer than 60 m along the line counts as adjacent, and the 10 m
    // radius reaches back a little): ≈ 450 of 1,000 m.
    const outAndBack = lineM([0, 0], [500, 0], [0, 0]);
    expect(outAndBackRatio(outAndBack)).toBeCloseTo(0.45, 2);
  });

  it('measures the stick of a lollipop', () => {
    // 300 m out, a 400 m square lap, 300 m back the same way: 300 of 1,000 m
    // retrace the stick (less a little at the bends).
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
    const ratio = outAndBackRatio(lollipop);
    expect(ratio).toBeGreaterThan(0.24);
    expect(ratio).toBeLessThan(0.31);
  });

  it('counts a return within 10 m (the same way, give or take noise)', () => {
    const sameWay = lineM([0, 0], [500, 0], [500, 6], [0, 6], [0, 0]);
    expect(outAndBackRatio(sameWay)).toBeGreaterThan(0.4);
  });

  it('does not count a loop round a narrow strip park or along opposite pavements', () => {
    // Up one side of a 12 m-wide, 300 m-long strip park and back down the other.
    const strip = lineM([0, 0], [300, 0], [300, 12], [0, 12], [0, 0]);
    expect(outAndBackRatio(strip)).toBeLessThan(0.02);
    const wide = lineM([0, 0], [500, 0], [500, 30], [0, 30], [0, 0]);
    expect(outAndBackRatio(wide)).toBeLessThan(0.01);
  });

  it('ignores repeats in the same direction (two laps)', () => {
    const lap: [number, number][] = [
      [0, 0],
      [200, 0],
      [200, 200],
      [0, 200],
      [0, 0],
    ];
    expect(outAndBackRatio(lineM(...lap, ...lap.slice(1)))).toBeLessThan(0.01);
  });

  it('is not fooled by the start and finish meeting', () => {
    // A loop that leaves north and returns from the west (they meet at 90°).
    const loop = lineM([0, 0], [0, 300], [300, 300], [300, -300], [-300, -300], [-300, 0], [0, 0]);
    expect(outAndBackRatio(loop)).toBeLessThan(0.01);
  });

  it('is 0 for degenerate lines', () => {
    expect(outAndBackRatio([])).toBe(0);
    expect(outAndBackRatio(lineM([0, 0], [100, 0]))).toBe(0);
    expect(outAndBackRatio([m(0, 0), m(0, 0), m(0, 0)])).toBe(0);
  });
});

describe('overlapWithRecent', () => {
  const loop = lineM([0, 0], [400, 0], [400, 400], [0, 400], [0, 0]);

  it('is 1 for the same loop and 0 with no recent walks', () => {
    expect(overlapWithRecent(loop, [loop])).toBeCloseTo(1, 3);
    expect(overlapWithRecent(loop, [])).toBe(0);
  });

  it('is direction-agnostic', () => {
    expect(overlapWithRecent(loop, [[...loop].reverse()])).toBeCloseTo(1, 3);
  });

  it('counts walks within 20 m, not 30 m', () => {
    // A walk 10 m inside: the whole 400 m south side, plus the first 30 m of
    // each side (within 20 m of the walk's ends): 460 of 1,600 m.
    const offset10 = lineM([0, 10], [400, 10]);
    // A walk 30 m outside the loop's south side touches nothing.
    const offset30 = lineM([0, -30], [400, -30]);
    expect(overlapWithRecent(loop, [offset10])).toBeCloseTo(460 / 1600, 2);
    expect(overlapWithRecent(loop, [offset30])).toBeLessThan(0.01);
  });

  it('measures a recent walk that covers half the loop', () => {
    // 800 m shared, plus 20 m at each end of the walk: 840 of 1,600 m.
    const half = lineM([0, 0], [400, 0], [400, 400]);
    expect(overlapWithRecent(loop, [half])).toBeCloseTo(840 / 1600, 2);
  });

  it('adds up several walks without double counting', () => {
    const half = lineM([0, 0], [400, 0], [400, 400]);
    const walks = [half, half, lineM([400, 0], [400, 400])];
    expect(overlapWithRecent(loop, walks)).toBeCloseTo(840 / 1600, 2);
  });

  it('ignores walks far away, and degenerate tracks', () => {
    expect(overlapWithRecent(loop, [lineM([5000, 5000], [6000, 5000])])).toBe(0);
    expect(overlapWithRecent(loop, [[m(0, 0)]])).toBe(0);
  });

  it('nearShare takes a custom radius', () => {
    const offset30 = lineM([0, 30], [400, 30]);
    // 400 m, plus 70 m up each side: 540 of 1,600 m.
    expect(nearShare(loop, [offset30], { radiusMeters: 40 })).toBeCloseTo(540 / 1600, 2);
  });
});

describe('sharedShare', () => {
  it('uses the larger one-way share, so a loop inside another counts as shared', () => {
    const big = lineM([0, 0], [800, 0], [800, 400], [0, 400], [0, 0]);
    const small = lineM([0, 0], [800, 0], [800, 100], [0, 100], [0, 0]);
    // small shares 1,040 of its 1,800 m with big; big shares 1,040 of 2,400 m.
    expect(nearShare(small, [big])).toBeCloseTo(1040 / 1800, 2);
    expect(nearShare(big, [small])).toBeCloseTo(1040 / 2400, 2);
    expect(sharedShare(big, small)).toBeCloseTo(nearShare(small, [big]), 6);
    expect(sharedShare(big, small)).toBeGreaterThan(nearShare(big, [small]));
  });
});
