import { describe, expect, it } from 'vitest';
import { lineLengthMeters } from './geometry';
import type { Line, Position } from './geo';
import { LoopProgress, loopDone, walkedPart } from './progress';
import { prepareRoute } from './routeLine';
import { at, seeded, syntheticLoop, toXY } from './syntheticWalk';

const pts = (...xy: [number, number][]): Line => xy.map(([x, y]) => at(x, y));

/** Points every `step` m along a line given in metres. */
function walkAlong(line: Line, step = 5, from = 0, to = Infinity): Position[] {
  const route = prepareRoute(line);
  const out: Position[] = [];
  for (let s = from; s <= Math.min(to, route.lengthM); s += step) out.push(route.pointAt(s)!);
  return out;
}

/** Offsets a position by metres. */
function shift(p: Position, dx: number, dy: number): Position {
  const q = at(0, 0);
  const one = at(1, 1);
  return [p[0] + dx * (one[0] - q[0]), p[1] + dy * (one[1] - q[1])];
}

describe('LoopProgress', () => {
  const loop = syntheticLoop(1500, 900);
  const L = lineLengthMeters(loop);

  it('tracks a full lap monotonically and auto-ends only at the finish', () => {
    const p = new LoopProgress(loop);
    let prev = 0;
    let firstAutoEnd: number | undefined;
    const walk = walkAlong(loop, 5);
    walk.forEach((pos, i) => {
      const s = p.update(pos);
      expect(s.share).toBeGreaterThanOrEqual(prev);
      prev = s.share;
      if (s.autoEnd && firstAutoEnd === undefined) firstAutoEnd = i * 5;
    });
    expect(p.state.share).toBeCloseTo(1, 2);
    expect(p.state.loopLengthM).toBeCloseTo(L, -1);
    // Within the last 30 m (plus a step), never at the start.
    expect(firstAutoEnd).toBeGreaterThan(L - 40);
  });

  it('does not end at the start before 50%', () => {
    const p = new LoopProgress(loop);
    for (const pos of walkAlong(loop, 5, 0, 100)) p.update(pos);
    // Walk straight back to the start.
    for (const pos of walkAlong(loop, 5, 0, 100).reverse()) p.update(pos);
    expect(p.state.nearStart).toBe(true);
    expect(p.state.autoEnd).toBe(false);
    expect(p.state.alongM).toBeCloseTo(100, -1);
  });

  it('never goes backwards when the walker turns round', () => {
    const p = new LoopProgress(loop);
    for (const pos of walkAlong(loop, 5, 0, 600)) p.update(pos);
    const before = p.state.alongM;
    for (const pos of walkAlong(loop, 5, 300, 600).reverse()) p.update(pos);
    expect(p.state.alongM).toBe(before);
    // And picks up again going forwards.
    for (const pos of walkAlong(loop, 5, 300, 900)) p.update(pos);
    expect(p.state.alongM).toBeGreaterThan(880);
  });

  it('keeps to the outward pass on a shared stem from the door', () => {
    // 200 m up the street, round a 400 m square, back down the same street.
    const stemLoop = pts([0, 0], [0, 200], [200, 200], [200, 400], [0, 400], [0, 200], [0, 0]);
    const len = lineLengthMeters(stemLoop);
    const p = new LoopProgress(stemLoop);
    const random = seeded(3);
    for (let y = 0; y <= 190; y += 5) {
      const s = p.update(shift(at(0, y), (random() - 0.5) * 8, 0));
      expect(s.alongM).toBeLessThan(y + 20);
    }
    // Round the square and back down the stem.
    for (const pos of walkAlong(stemLoop, 5, 190)) p.update(pos);
    expect(p.state.share).toBeCloseTo(1, 2);
    expect(p.state.autoEnd).toBe(true);
    expect(len).toBeGreaterThan(1000);
  });

  it("doesn't jump to the return path on the other side of a hedge", () => {
    // Out along y = 0, back along y = 20 (a hairpin), GPS wobbling 12 m north.
    const hairpin = pts([0, 0], [500, 0], [500, 20], [0, 20], [0, 0]);
    const p = new LoopProgress(hairpin);
    for (let x = 0; x <= 480; x += 5) {
      const s = p.update(at(x, 12));
      expect(s.alongM).toBeLessThan(x + 30);
    }
    expect(p.state.share).toBeLessThan(0.5);
  });

  it('keeps to the right pass through a figure-of-eight crossing', () => {
    // Two squares sharing a corner at (200, 200): the crossing is passed twice.
    const eight = pts([0, 0], [200, 0], [200, 400], [400, 400], [400, 200], [0, 200], [0, 0]);
    const p = new LoopProgress(eight);
    for (const pos of walkAlong(eight, 5, 0, 300)) p.update(pos);
    // At the crossing on the first pass (s ≈ 400) progress must not jump to
    // the second pass (s ≈ 1200).
    for (const pos of walkAlong(eight, 5, 300, 420)) p.update(pos);
    expect(p.state.alongM).toBeLessThan(450);
  });

  it('accepts a shortcut once the walker is back on a later part', () => {
    const p = new LoopProgress(loop);
    for (const pos of walkAlong(loop, 10, 0, 0.4 * L)) p.update(pos);
    const from = prepareRoute(loop).pointAt(0.4 * L)!;
    const to = prepareRoute(loop).pointAt(0.8 * L)!;
    // Cut across.
    for (let i = 0; i <= 50; i++) {
      const f = i / 50;
      p.update([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f]);
    }
    // One fix close to the later part isn't enough...
    expect(p.state.share).toBeLessThan(0.41);
    // ...three in a row are.
    p.update(to);
    p.update(to);
    expect(p.state.share).toBeGreaterThan(0.79);
  });

  it('a single stray fix near a later part does not jump progress', () => {
    const p = new LoopProgress(loop);
    for (const pos of walkAlong(loop, 10, 0, 300)) p.update(pos);
    p.update(prepareRoute(loop).pointAt(0.7 * L)!);
    expect(p.state.alongM).toBeLessThan(320);
  });

  it('does not auto-end at the midpoint of a two-petal loop through the start', () => {
    // Petal 1 north, back through the start, petal 2 south.
    const petals = pts(
      [0, 0],
      [0, 300],
      [300, 300],
      [300, 0],
      [0, 0],
      [0, -300],
      [-300, -300],
      [-300, 0],
      [0, 0],
    );
    const p = new LoopProgress(petals);
    const route = prepareRoute(petals);
    for (const pos of walkAlong(petals, 5, 0, route.lengthM / 2)) p.update(pos);
    expect(p.state.share).toBeGreaterThan(0.49);
    expect(p.state.nearStart).toBe(true);
    expect(p.state.autoEnd).toBe(false);
    for (const pos of walkAlong(petals, 5, route.lengthM / 2)) p.update(pos);
    expect(p.state.autoEnd).toBe(true);
  });

  it('gives the walked and remaining parts for the map', () => {
    const p = new LoopProgress(loop);
    for (const pos of walkAlong(loop, 10, 0, 1234)) p.update(pos);
    const walked = p.walkedLine();
    const remaining = p.remainingLine();
    expect(lineLengthMeters(walked)).toBeCloseTo(p.state.alongM, -1);
    expect(lineLengthMeters(walked) + lineLengthMeters(remaining)).toBeCloseTo(L, -1);
    expect(walked[0]).toEqual(loop[0]);
    expect(lineLengthMeters(walkedPart(loop, 500))).toBeCloseTo(500, 0);
    expect(walkedPart(loop, 0)).toEqual([]);
  });

  it('reports distance from the loop and the projected point', () => {
    const p = new LoopProgress(pts([0, 0], [1000, 0], [1000, 500], [0, 500], [0, 0]));
    // Distance is to the loop anywhere, from the first fix.
    const first = p.update(at(300, 25));
    expect(first.distanceFromLoopM).toBeCloseTo(25, 0);
    expect(first.phase).toBe('locating');
    expect(first.alongM).toBe(0);
    for (let x = 0; x <= 10; x++) p.update(at(x, 5));
    const s = p.update(at(15, 4));
    expect(s.distanceFromLoopM).toBeCloseTo(4, 0);
    expect(s.onLoop).toBeDefined();
  });

  it('copes with an empty or one-point loop', () => {
    const empty = new LoopProgress([]);
    expect(empty.update(at(0, 0)).share).toBe(0);
    const one = new LoopProgress([at(0, 0)]);
    const s = one.update(at(0, 0));
    expect(s.share).toBe(0);
    expect(s.autoEnd).toBe(false);
  });
});

describe('LoopProgress: wrong way, mid-loop starts and walked distance', () => {
  const loop = syntheticLoop(1500, 900);
  const route = prepareRoute(loop);
  const L = route.lengthM;
  /** Positions every `step` m from loop position `from` to `to` (either direction, wrapping). */
  const along = (from: number, to: number, step = 1.4): Position[] => {
    const out: Position[] = [];
    const dir = to >= from ? 1 : -1;
    for (let a = from; dir > 0 ? a <= to : a >= to; a += dir * step) {
      out.push(route.pointAt(((a % L) + L) % L)!);
    }
    return out;
  };

  it('walking backwards from the start is not 99% done, and never auto-ends there', () => {
    const p = new LoopProgress(loop);
    let walked = 0;
    for (const pos of along(L, L - 300)) p.update(pos, (walked += 1.4));
    expect(p.state.reversed).toBe(true);
    expect(p.state.share).toBeLessThan(0.08);
    // Turn round and go back to the start.
    for (const pos of along(L - 300, L)) p.update(pos, (walked += 1.4));
    expect(p.state.nearStart).toBe(true);
    expect(p.state.autoEnd).toBe(false);
    expect(p.state.share).toBeLessThan(0.08);
  });

  it('a few wrong steps then the right way round tracks forwards', () => {
    const p = new LoopProgress(loop);
    for (const pos of along(L, L - 60)) p.update(pos);
    for (const pos of along(L - 60, L)) p.update(pos);
    for (const pos of along(0, 400)) p.update(pos);
    expect(p.state.reversed).toBe(false);
    expect(p.state.alongM).toBeGreaterThan(380);
    expect(p.state.alongM).toBeLessThan(420);
  });

  it('the whole loop backwards: reversed progress, auto-end only at the finish', () => {
    const p = new LoopProgress(loop);
    let walked = 0;
    let firedAt: number | undefined;
    for (const [i, pos] of along(L, 0).entries()) {
      const s = p.update(pos, (walked += 1.4));
      if (s.autoEnd && firedAt === undefined) firedAt = i * 1.4;
    }
    expect(p.state.reversed).toBe(true);
    expect(p.state.share).toBeGreaterThan(0.99);
    expect(firedAt).toBeGreaterThan(L - 40);
    // The walked line runs the way the walker went.
    const walkedLine = p.walkedLine();
    expect(lineLengthMeters(walkedLine)).toBeCloseTo(L, -1);
  });

  it('starting mid-loop counts from where the walker joined', () => {
    const p = new LoopProgress(loop);
    for (const pos of along(1500, 1700)) p.update(pos);
    // Not 37%: 200 m walked of the loop.
    expect(p.state.alongM).toBeGreaterThan(180);
    expect(p.state.alongM).toBeLessThan(205);
    // Round the whole loop back to where they joined: done, and auto-end there.
    let walked = 200;
    for (const pos of along(1700, 1500 + L)) p.update(pos, (walked += 1.4));
    expect(p.state.share).toBeGreaterThan(0.99);
    expect(p.state.autoEnd).toBe(true);
  });

  it('needs the walked distance too: a shortcut home at 60% only auto-ends with 50% walked', () => {
    const stem = pts([0, 0], [0, 400], [400, 400], [400, 0], [0, 0]);
    const p = new LoopProgress(stem);
    const r = prepareRoute(stem);
    // Walk 60% honestly but report a short filter distance (GPS gap).
    for (let a = 0; a <= 0.6 * r.lengthM; a += 2) p.update(r.pointAt(a)!, a * 0.5);
    // Cut straight back to the start.
    const from = r.pointAt(0.6 * r.lengthM)!;
    for (let i = 0; i <= 40; i++) {
      const f = i / 40;
      p.update([from[0] + (stem[0]![0] - from[0]) * f, from[1] + (stem[0]![1] - from[1]) * f], 500);
    }
    expect(p.state.nearStart).toBe(true);
    expect(p.state.autoEnd).toBe(false);
    p.update(stem[0]!, 0.5 * r.lengthM + 1);
    p.update(stem[0]!, 0.5 * r.lengthM + 2);
    p.update(stem[0]!, 0.5 * r.lengthM + 3);
    expect(p.state.autoEnd).toBe(true);
  });

  it('with start: home, auto-end waits until the walker is back home, not at the loop start', () => {
    const [sx, sy] = toXY(route.pointAt(0)!);
    const home = at(sx - 46, sy - 46); // 65 m from the loop's first vertex
    const p = new LoopProgress(loop, { start: home });
    let walked = 0;
    const stemOut = Array.from({ length: 47 }, (_, i) => at(sx - 46 + i, sy - 46 + i));
    for (const pos of stemOut) p.update(pos, (walked += 1.4));
    for (const pos of along(0, L)) {
      const s = p.update(pos, (walked += 1.4));
      expect(s.autoEnd).toBe(false);
    }
    let fired = false;
    for (const pos of [...stemOut].reverse())
      fired = p.update(pos, (walked += 1.4)).autoEnd || fired;
    expect(fired).toBe(true);
  });

  it('loopDone: true from the last 100 m of the loop, and still true walking home from it', () => {
    // Decision 67: the loop starts 250 m from where the walk began.
    const [sx, sy] = toXY(route.pointAt(0)!);
    // South of the loop's first vertex, which is on its bottom edge.
    const home = at(sx, sy - 250);
    const stem = Array.from({ length: 179 }, (_, i) => at(sx, sy - 250 + i * 1.4));
    const p = new LoopProgress(loop, { start: home });
    let walked = 0;
    for (const pos of stem) expect(loopDone(p.update(pos, (walked += 1.4)))).toBe(false);
    let doneAt: number | undefined;
    for (const [i, pos] of along(0, L).entries()) {
      const done = loopDone(p.update(pos, (walked += 1.4)));
      if (done && doneAt === undefined) doneAt = i * 1.4;
      if (doneAt !== undefined) expect(done).toBe(true);
    }
    expect(doneAt).toBeGreaterThan(L - 105);
    expect(doneAt).toBeLessThan(L - 95);
    for (const pos of [...stem].reverse()) {
      expect(loopDone(p.update(pos, (walked += 1.4)))).toBe(true);
    }
    expect(p.state.autoEnd).toBe(true);
  });

  it('loopDone: not before tracking, not for a free walk, and at most 20% of a short loop', () => {
    expect(loopDone(null)).toBe(false);
    expect(loopDone({ phase: 'choosing', remainingM: 10, loopLengthM: 1000 })).toBe(false);
    expect(loopDone({ phase: 'tracking', remainingM: 100, loopLengthM: 1000 })).toBe(true);
    expect(loopDone({ phase: 'tracking', remainingM: 101, loopLengthM: 1000 })).toBe(false);
    expect(loopDone({ phase: 'tracking', remainingM: 90, loopLengthM: 400 })).toBe(false);
    expect(loopDone({ phase: 'tracking', remainingM: 80, loopLengthM: 400 })).toBe(true);
    expect(loopDone({ phase: 'tracking', remainingM: 0, loopLengthM: 0 })).toBe(false);
  });
});
