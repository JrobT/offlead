import { describe, expect, it } from 'vitest';
import { lineLengthMeters } from './geometry';
import type { Line } from './geo';
import { at, rawDistanceM, seeded, syntheticLoop, syntheticWalk, toXY } from './syntheticWalk';
import { filterTrack, TrackFilter, trackSegments } from './trackFilter';
import type { TrackPoint } from './walk';

const T0 = Date.UTC(2026, 9, 27, 7, 0, 0);

/** A fix `x` m east and `y` m north of the synthetic origin, `sec` after T0. */
function fix(x: number, y: number, sec: number, accuracy = 4): TrackPoint {
  const [lng, lat] = at(x, y);
  return { lat, lng, t: T0 + Math.round(sec * 1000), accuracy };
}

/** Walk east at `speed` m/s with a fix every second. */
function eastward(seconds: number, speed = 1.9, startSec = 0, y = 0): TrackPoint[] {
  return Array.from({ length: seconds + 1 }, (_, i) => fix(i * speed, y, startSec + i));
}

/** Largest distance (m) of any kept point from the line y = 0. */
function maxOffLine(points: readonly TrackPoint[]): number {
  return Math.max(...points.map((p) => Math.abs(toXY([p.lng, p.lat])[1])));
}

describe('filterTrack: the real problem', () => {
  // The founder's first real walk (shape only): accuracy spikes to 157 m,
  // 59 km/h jumps into 20–50 m excursions that last a few seconds, drift,
  // sniff stops and a gap. 24 different walks of the same synthetic loop.
  const loop = syntheticLoop();
  const truth = lineLengthMeters(loop);
  const walks = Array.from({ length: 24 }, (_, i) =>
    syntheticWalk(loop, {
      seed: i + 1,
      stops: [
        [600, 60],
        [1500, 120],
      ],
      gaps: [[900, 9]],
    }),
  );

  it('the raw track is badly inflated (the test means something)', () => {
    for (const w of walks) expect(rawDistanceM(w.fixes) / truth).toBeGreaterThan(1.5);
  });

  it('cleans every walk to within 2% of the true path', () => {
    const errors = walks.map((w) => filterTrack(w.fixes).distanceM / truth - 1);
    for (const e of errors) expect(Math.abs(e)).toBeLessThan(0.02);
    // And on average much better than that.
    const mean = errors.reduce((s, e) => s + Math.abs(e), 0) / errors.length;
    expect(mean).toBeLessThan(0.012);
  });

  it('drops spikes on accuracy or speed, and undoes excursions', () => {
    const r = filterTrack(walks[0]!.fixes);
    expect(r.counts.droppedAccuracy).toBeGreaterThan(0);
    expect(r.counts.droppedSpeed).toBeGreaterThan(0);
    expect(r.counts.droppedExcursion).toBeGreaterThan(0);
    const total =
      r.counts.accepted +
      r.counts.droppedAccuracy +
      r.counts.droppedSpeed +
      r.counts.droppedJump +
      r.counts.droppedExcursion +
      r.counts.droppedInvalid;
    expect(total).toBe(walks[0]!.fixes.length);
  });

  it('measures moving time without the stops', () => {
    for (const w of walks.slice(0, 6)) {
      const r = filterTrack(w.fixes);
      // 3 minutes of stops; moving time is within a minute of the truth.
      expect(Math.abs(r.movingSec - w.movingSec)).toBeLessThan(60);
      expect(r.movingSec).toBeLessThan(w.durationSec - 120);
    }
  });

  it('tolerates 7× noisier fixes (1.5 m white noise) within 4%', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const w = syntheticWalk(loop, { seed, whiteSigmaM: 1.5 });
      expect(Math.abs(filterTrack(w.fixes).distanceM / truth - 1)).toBeLessThan(0.04);
    }
  });

  it('matches a clean track almost exactly', () => {
    const w = syntheticWalk(loop, {
      seed: 3,
      spikeEverySec: 0,
      jumpEverySec: 0,
      whiteSigmaM: 0,
      driftSigmaM: 0,
    });
    const r = filterTrack(w.fixes);
    expect(Math.abs(r.distanceM / truth - 1)).toBeLessThan(0.005);
    expect(r.counts.droppedExcursion).toBe(0);
  });
});

describe('filterTrack: city blocks (sharp turns, no faults)', () => {
  // 90° turns every 60 m and 9 s gaps must not look like excursions.
  const path: Line = [];
  for (let i = 0; i <= 40; i++) {
    const x = Math.floor((i + 1) / 2) * 60;
    const y = Math.floor(i / 2) * 60 * (i % 4 < 2 ? 1 : 1);
    path.push(at(x, y));
  }
  const truth = lineLengthMeters(path);

  it('keeps the distance within 1.5% and undoes almost nothing', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const w = syntheticWalk(path, {
        seed,
        spikeEverySec: 0,
        jumpEverySec: 0,
        gaps: [
          [200, 9],
          [500, 9],
        ],
      });
      const r = filterTrack(w.fixes);
      expect(Math.abs(r.distanceM / truth - 1)).toBeLessThan(0.015);
      expect(r.counts.droppedExcursion).toBeLessThan(10);
      expect(r.counts.reanchors).toBe(0);
    }
  });
});

describe('TrackFilter gates', () => {
  it('drops fixes reporting worse than 20 m', () => {
    const fixes = eastward(30).map((f, i) => (i % 3 === 1 ? { ...f, accuracy: 25 } : f));
    const r = filterTrack(fixes);
    expect(r.counts.droppedAccuracy).toBe(10);
    expect(r.distanceM).toBeCloseTo(57, 0);
  });

  it('drops a 150 m spike that claims good accuracy', () => {
    const fixes = eastward(60);
    fixes[30] = fix(30 * 1.9, 150, 30, 5);
    const r = filterTrack(fixes);
    expect(r.counts.droppedSpeed).toBe(1);
    expect(r.distanceM).toBeGreaterThan(112);
    expect(r.distanceM).toBeLessThan(116);
    expect(maxOffLine(r.points)).toBeLessThan(1);
  });

  it('undoes a 35 m excursion entered and left at 59 km/h', () => {
    // Walking east; 60 s in the fixes jump 35 m north (in ~2 steps at
    // 16.4 m/s), sit there for 15 s, then jump back.
    const fixes: TrackPoint[] = [];
    for (let i = 0; i <= 150; i++) {
      const s = i;
      let off = 0;
      if (s >= 60 && s < 62) off = (s - 59) * 16.4;
      else if (s >= 62 && s < 77) off = 35;
      else if (s >= 77 && s < 79) off = 35 - (s - 76) * 16.4;
      fixes.push(fix(s * 1.9, Math.max(0, off), s, off > 0 ? 6 : 4));
    }
    const r = filterTrack(fixes);
    expect(Math.abs(r.distanceM - 150 * 1.9)).toBeLessThan(150 * 1.9 * 0.02);
    expect(maxOffLine(r.points)).toBeLessThan(12);
  });

  it('follows a real sideways step that never jumps back', () => {
    // The walker crosses a road: 12 m north over 8 s, then carries on.
    const fixes: TrackPoint[] = [];
    for (let s = 0; s <= 120; s++) {
      const y = s < 50 ? 0 : s < 58 ? (s - 50) * 1.5 : 12;
      fixes.push(fix(s * 1.6, y, s));
    }
    const r = filterTrack(fixes);
    const truth = 120 * 1.6 + 12 * 0.2;
    expect(Math.abs(r.distanceM - truth) / truth).toBeLessThan(0.02);
    const last = r.points[r.points.length - 1]!;
    expect(toXY([last.lng, last.lat])[1]).toBeGreaterThan(10);
  });

  it('drops invalid, duplicate and out-of-order fixes', () => {
    const f = new TrackFilter();
    expect(f.push(fix(0, 0, 0))).toBe('kept');
    expect(f.push(fix(1, 0, 0))).toBe('dropped-invalid');
    expect(f.push(fix(1, 0, -1))).toBe('dropped-invalid');
    expect(f.push({ ...fix(1, 0, 1), lat: Number.NaN })).toBe('dropped-invalid');
    expect(f.push({ ...fix(1, 0, 2), accuracy: -1 })).toBe('dropped-invalid');
    expect(f.push({ ...fix(1, 0, 3), lat: 91 })).toBe('dropped-invalid');
    expect(f.counts.droppedInvalid).toBe(5);
    expect(f.counts.accepted).toBe(1);
  });

  it('re-anchors after a bus ride instead of freezing, without counting the ride', () => {
    // 2 minutes walking, 3 minutes at 30 km/h, 2 minutes walking.
    const fixes: TrackPoint[] = [];
    let x = 0;
    for (let s = 0; s <= 420; s++) {
      fixes.push(fix(x, 0, s));
      x += s < 120 || s >= 300 ? 1.5 : 8.33;
    }
    const r = filterTrack(fixes);
    expect(r.counts.reanchors).toBeGreaterThan(0);
    expect(r.breaks.length).toBeGreaterThan(0);
    // The walking parts (2 × 180 m) and a little of the ride at most.
    expect(r.distanceM).toBeLessThan(500);
    expect(r.distanceM).toBeGreaterThan(300);
  });
});

describe('TrackFilter smoothing and time', () => {
  it('adds nothing while standing still with jitter', () => {
    const random = seeded(7);
    const fixes = Array.from({ length: 300 }, (_, s) =>
      fix((random() - 0.5) * 6, (random() - 0.5) * 6, s, 4),
    );
    const r = filterTrack(fixes);
    expect(r.distanceM).toBeLessThan(10);
    expect(r.movingSec).toBeLessThan(30);
  });

  it('counts a fix gap while walking as moving, and a long stop as not', () => {
    // Walk 60 s, no fixes for 60 s while walking on, walk 60 s.
    const walkGap = [
      ...eastward(60),
      ...eastward(60, 1.9, 120).map((f, i) => fix((120 + i) * 1.9, 0, 120 + i)),
    ];
    const a = filterTrack(walkGap);
    expect(a.movingSec).toBeGreaterThan(170);
    expect(a.distanceM).toBeCloseTo(180 * 1.9, -1);

    // Walk 60 s, stand still 120 s (fixes keep coming), walk 60 s.
    const stop: TrackPoint[] = [];
    for (let s = 0; s <= 240; s++) {
      const x = s < 60 ? s * 1.9 : s < 180 ? 60 * 1.9 : (s - 120) * 1.9;
      stop.push(fix(x, 0, s));
    }
    const b = filterTrack(stop);
    expect(b.movingSec).toBeGreaterThan(110);
    expect(b.movingSec).toBeLessThan(140);
  });

  it('breakSegment splits the track and adds no distance across a pause', () => {
    const f = new TrackFilter();
    for (const p of eastward(30)) f.push(p);
    f.breakSegment();
    // Resume 200 m further on (the walker carried the phone paused).
    for (const p of eastward(30, 1.9, 300).map((q, i) => fix(257 + i * 1.9, 0, 300 + i))) f.push(p);
    f.flush();
    const r = f.snapshot();
    expect(r.breaks).toHaveLength(1);
    expect(r.distanceM).toBeCloseTo(2 * 30 * 1.9, -1);
    const segments = trackSegments(r);
    expect(segments).toHaveLength(2);
    expect(segments[0]!.length + segments[1]!.length).toBe(r.points.length);
  });

  it('streams the same result as the batch filter', () => {
    const w = syntheticWalk(syntheticLoop(800, 500), { seed: 5 });
    const f = new TrackFilter();
    for (const p of w.fixes) f.push(p);
    f.flush();
    expect(f.snapshot()).toEqual(filterTrack(w.fixes));
    expect(f.current).toBeDefined();
    expect(f.currentPosition).toHaveLength(2);
  });

  it('keeps points at least the minimum step apart', () => {
    const r = filterTrack(eastward(100));
    for (let i = 1; i < r.points.length; i++) {
      const a = toXY([r.points[i - 1]!.lng, r.points[i - 1]!.lat]);
      const b = toXY([r.points[i]!.lng, r.points[i]!.lat]);
      // The final flushed point may be closer.
      if (i < r.points.length - 1)
        expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeGreaterThanOrEqual(4.99);
    }
  });

  it('handles an empty track', () => {
    const r = filterTrack([]);
    expect(r).toEqual({
      points: [],
      breaks: [],
      distanceM: 0,
      movingSec: 0,
      counts: {
        accepted: 0,
        droppedAccuracy: 0,
        droppedSpeed: 0,
        droppedJump: 0,
        droppedExcursion: 0,
        droppedInvalid: 0,
        reanchors: 0,
      },
    });
  });
});
