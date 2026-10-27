// Synthetic GPS walks for tests and benchmarks only (not exported from the
// package). They reproduce the shape of the problems in the founder's first
// real walk without using it: accuracy spikes up to ~157 m, sudden jumps at
// up to 59 km/h, slow drift, sniff stops and fix gaps. Geometry is built
// around a London origin (Clapham), never the founder's area.
import type { Line, Position } from './geo';
import type { TrackPoint } from './walk';

const METRES_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;
/** Clapham, London. */
export const SYNTH_ORIGIN: Position = [-0.147, 51.46];
const KX = METRES_PER_DEGREE * Math.cos((SYNTH_ORIGIN[1] * Math.PI) / 180);

/** A position `x` m east and `y` m north of SYNTH_ORIGIN. */
export function at(x: number, y: number): Position {
  return [SYNTH_ORIGIN[0] + x / KX, SYNTH_ORIGIN[1] + y / METRES_PER_DEGREE];
}

/** Metres east / north of SYNTH_ORIGIN for a position. */
export function toXY(p: Position): [number, number] {
  return [(p[0] - SYNTH_ORIGIN[0]) * KX, (p[1] - SYNTH_ORIGIN[1]) * METRES_PER_DEGREE];
}

/** Deterministic PRNG (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DRIFT_SMOOTH_SEC = 10;
const BURST_SEC = 5;
/** Poor-accuracy fixes are off by about this share of their accuracy. */
const POOR_NOISE = 0.5;

function gaussian(random: () => number): number {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * A closed loop through park-like curves: a rounded rectangle with gentle
 * wiggles, `widthM` × `heightM`, starting and ending at the origin corner.
 */
export function syntheticLoop(widthM = 1500, heightM = 900, wiggleM = 25): Line {
  const pts: [number, number][] = [];
  const r = Math.min(widthM, heightM) * 0.25;
  const corners: [number, number, number][] = [
    [widthM - r, r, -90],
    [widthM - r, heightM - r, 0],
    [r, heightM - r, 90],
    [r, r, 180],
  ];
  // Straight edges with wiggles, then a quarter-circle at each corner.
  const edge = (x0: number, y0: number, x1: number, y1: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(2, Math.round(len / 20));
    const nx = -(y1 - y0) / len;
    const ny = (x1 - x0) / len;
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const w = Math.sin(f * Math.PI * 6) * wiggleM * Math.sin(f * Math.PI);
      pts.push([x0 + (x1 - x0) * f + nx * w, y0 + (y1 - y0) * f + ny * w]);
    }
  };
  const arc = (cx: number, cy: number, startDeg: number) => {
    for (let i = 0; i < 9; i++) {
      const a = ((startDeg + (i / 9) * 90) * Math.PI) / 180;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  edge(r, 0, widthM - r, 0);
  arc(...corners[0]!);
  edge(widthM, r, widthM, heightM - r);
  arc(...corners[1]!);
  edge(widthM - r, heightM, r, heightM);
  arc(...corners[2]!);
  edge(0, heightM - r, 0, r);
  arc(...corners[3]!);
  pts.push([r, 0]);
  return pts.map(([x, y]) => at(x, y));
}

export interface SyntheticWalkOptions {
  seed?: number;
  /** Walking speed (m/s). Default 1.89 (6.8 km/h, the founder's pace). */
  speedMps?: number;
  /** Mean time between fixes (s). Default 0.9. */
  fixIntervalSec?: number;
  /** Start time (epoch ms). */
  startT?: number;
  /** White noise σ per axis (m). Default 0.5 (the real walk measured ~0.2). */
  whiteSigmaM?: number;
  /** Slow drift σ per axis (m) and its time constant (s). */
  driftSigmaM?: number;
  driftTauSec?: number;
  /** One spike fix every this many seconds (0 = none). Default 120. */
  spikeEverySec?: number;
  /** Spike offset (m), or a [min, max] range. Default 150. */
  spikeOffsetM?: number | [number, number];
  /** Share of spikes that report their poor accuracy (100–157 m); the rest claim 5–10 m. Default 0.5. */
  spikeHonestShare?: number;
  /** Every this many seconds, 5 s of fixes 0.2 s apart (0 = none). */
  burstEverySec?: number;
  /** Stretches of poor accuracy (22–35 m, with matching noise): [at elapsed s, for s]. */
  poorStretches?: [atSec: number, durationSec: number][];
  /** One fast excursion every this many seconds (0 = none). Default 180. */
  jumpEverySec?: number;
  /** Speed of the excursion's jump out and back (km/h). Default 59. */
  jumpKmh?: number;
  /** Stops: [after this many seconds of walking, for this long]. */
  stops?: [atSec: number, durationSec: number][];
  /** Gaps with no fixes: [at this elapsed time, for this long]. */
  gaps?: [atSec: number, durationSec: number][];
}

export interface SyntheticWalk {
  fixes: TrackPoint[];
  /** The true position at each fix. */
  truth: Position[];
  /** Distance walked (m) at each fix. */
  walkedM: number[];
  /** Fault applied to each fix. */
  fault: ('none' | 'spike' | 'excursion' | 'poor')[];
  /** The path actually walked. */
  path: Line;
  /** Elapsed seconds walking (excluding stops). */
  movingSec: number;
  durationSec: number;
}

interface Excursion {
  start: number;
  hold: number;
  offsetM: number;
  dir: number;
  /** Reported accuracy during it. */
  acc: number;
}

/** Walks `path` once with realistic GPS faults. */
export function syntheticWalk(path: Line, options: SyntheticWalkOptions = {}): SyntheticWalk {
  const o = {
    seed: 1,
    speedMps: 1.89,
    fixIntervalSec: 0.9,
    startT: Date.UTC(2026, 9, 27, 7, 0, 0),
    whiteSigmaM: 0.5,
    driftSigmaM: 3,
    driftTauSec: 60,
    spikeEverySec: 120,
    spikeOffsetM: 150 as number | [number, number],
    spikeHonestShare: 0.5,
    burstEverySec: 0,
    poorStretches: [] as [number, number][],
    jumpEverySec: 180,
    jumpKmh: 59,
    stops: [] as [number, number][],
    gaps: [] as [number, number][],
    ...options,
  };
  const random = seeded(o.seed);
  const xy = path.map(toXY);
  const cum: number[] = [0];
  for (let i = 1; i < xy.length; i++) {
    cum.push(cum[i - 1]! + Math.hypot(xy[i]![0] - xy[i - 1]![0], xy[i]![1] - xy[i - 1]![1]));
  }
  const total = cum[cum.length - 1]!;
  const pointAt = (s: number): [number, number] => {
    let i = 0;
    while (i + 2 < cum.length && cum[i + 1]! < s) i++;
    const seg = cum[i + 1]! - cum[i]!;
    const f = seg > 0 ? Math.min(1, Math.max(0, (s - cum[i]!) / seg)) : 0;
    const a = xy[i]!;
    const b = xy[i + 1]!;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };

  const jumpMps = o.jumpKmh / 3.6;
  const fixes: TrackPoint[] = [];
  const truth: Position[] = [];
  const walkedM: number[] = [];
  const fault: SyntheticWalk['fault'] = [];
  let elapsed = 0;
  let walked = 0;
  let movingSec = 0;
  let ou: [number, number] = [0, 0];
  let drift: [number, number] = [0, 0];
  let poorErr: [number, number] = [0, 0];
  let excursion: Excursion | undefined;
  let nextSpike = o.spikeEverySec > 0 ? o.spikeEverySec * (0.5 + random()) : Infinity;
  let nextJump = o.jumpEverySec > 0 ? o.jumpEverySec * (0.5 + random()) : Infinity;
  const stops = [...o.stops].sort((a, b) => a[0] - b[0]);

  while (walked < total) {
    const inBurst = o.burstEverySec > 0 && elapsed % o.burstEverySec >= o.burstEverySec - BURST_SEC;
    const dt = inBurst ? 0.2 : o.fixIntervalSec * (0.8 + 0.4 * random());
    elapsed += dt;
    const stop = stops[0];
    if (stop && movingSec >= stop[0]) {
      stop[1] -= dt;
      if (stop[1] <= 0) stops.shift();
    } else {
      walked = Math.min(total, walked + o.speedMps * dt);
      movingSec += dt;
    }
    // Slow drift: Ornstein–Uhlenbeck, low-passed so it is smooth like real
    // GPS error (the chipset already filters; real fix-to-fix jitter is
    // well under a metre).
    const k = dt / o.driftTauSec;
    const sd = o.driftSigmaM * Math.sqrt(2 * k);
    ou = [ou[0] - ou[0] * k + sd * gaussian(random), ou[1] - ou[1] * k + sd * gaussian(random)];
    const ks = Math.min(1, dt / DRIFT_SMOOTH_SEC);
    drift = [drift[0] + (ou[0] - drift[0]) * ks, drift[1] + (ou[1] - drift[1]) * ks];

    if (o.gaps.some(([a, len]) => elapsed >= a && elapsed < a + len)) continue;

    const [tx, ty] = pointAt(walked);
    let x = tx + drift[0] + o.whiteSigmaM * gaussian(random);
    let y = ty + drift[1] + o.whiteSigmaM * gaussian(random);
    let acc = 3 + 3 * random();
    let kind: SyntheticWalk['fault'][number] = 'none';
    const poor = o.poorStretches.some(([a, len]) => elapsed >= a && elapsed < a + len);
    if (poor) {
      acc = 22 + 13 * random();
      poorErr = [
        poorErr[0] * 0.7 + 0.3 * POOR_NOISE * acc * gaussian(random),
        poorErr[1] * 0.7 + 0.3 * POOR_NOISE * acc * gaussian(random),
      ];
      x += poorErr[0];
      y += poorErr[1];
      kind = 'poor';
    }

    if (!poor && !excursion && elapsed >= nextJump) {
      excursion = {
        start: elapsed,
        hold: 4 + 10 * random(),
        offsetM: 20 + 30 * random(),
        dir: random() * 2 * Math.PI,
        // Half the time the phone admits it, half the time it doesn't.
        acc: random() < 0.5 ? 6 + 6 * random() : 12 + 8 * random(),
      };
      nextJump = elapsed + o.jumpEverySec * (0.5 + random());
    }
    if (excursion) {
      const ramp = excursion.offsetM / jumpMps;
      const e = elapsed - excursion.start;
      let off: number;
      if (e < ramp) off = jumpMps * e;
      else if (e < ramp + excursion.hold) off = excursion.offsetM;
      else if (e < 2 * ramp + excursion.hold)
        off = excursion.offsetM - jumpMps * (e - ramp - excursion.hold);
      else {
        off = 0;
        excursion = undefined;
      }
      if (excursion) {
        x += off * Math.cos(excursion.dir);
        y += off * Math.sin(excursion.dir);
        acc = excursion.acc;
        kind = 'excursion';
      }
    }

    if (!poor && elapsed >= nextSpike) {
      const a = random() * 2 * Math.PI;
      const r = o.spikeOffsetM;
      const off = typeof r === 'number' ? r : r[0] + (r[1] - r[0]) * random();
      x = tx + off * Math.cos(a);
      y = ty + off * Math.sin(a);
      // Some spikes report their bad accuracy (up to 157 m), some lie.
      acc = random() < o.spikeHonestShare ? 100 + 57 * random() : 5 + 5 * random();
      nextSpike = elapsed + o.spikeEverySec * (0.5 + random());
      kind = 'spike';
    }

    const [lng, lat] = at(x, y);
    fixes.push({ lat, lng, t: Math.round(o.startT + elapsed * 1000), accuracy: acc });
    truth.push(at(tx, ty));
    walkedM.push(walked);
    fault.push(kind);
  }
  return { fixes, truth, walkedM, fault, path, movingSec, durationSec: elapsed };
}

/** The raw sum of fix-to-fix distances, as a naive recorder would measure it. */
export function rawDistanceM(fixes: readonly TrackPoint[]): number {
  let d = 0;
  for (let i = 1; i < fixes.length; i++) {
    const a = toXY([fixes[i - 1]!.lng, fixes[i - 1]!.lat]);
    const b = toXY([fixes[i]!.lng, fixes[i]!.lat]);
    d += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return d;
}
