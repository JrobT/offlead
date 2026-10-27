// Per-fix cost of the live walk pipeline (trackFilter → progress → offRoute)
// over a 60-minute walk at 1 fix per second (3,600 fixes). The budget is
// < 5 ms per fix on an A15-class phone; locally it must be far under 1 ms.
// Prints a BENCH line that docs/evidence/CORE-W2/benchmark.txt records.
import { describe, expect, it } from 'vitest';
import type { Line } from './geo';
import { OffRouteDetector } from './offRoute';
import { LoopProgress } from './progress';
import { prepareRoute } from './routeLine';
import { syntheticLoop, syntheticWalk } from './syntheticWalk';
import { TrackFilter } from './trackFilter';
import type { TrackPoint } from './walk';

/** Resamples a line every `stepM` metres (a dense routed loop). */
function densify(line: Line, stepM: number): Line {
  const route = prepareRoute(line);
  const out: Line = [];
  for (let s = 0; s < route.lengthM; s += stepM) out.push(route.pointAt(s)!);
  out.push(route.pointAt(route.lengthM)!);
  return out;
}

interface Timing {
  filter: number;
  progress: number;
  offRoute: number;
  total: number;
  maxFix: number;
}

function run(loop: Line, fixes: readonly TrackPoint[]): Timing {
  const filter = new TrackFilter();
  const route = prepareRoute(loop);
  const progress = new LoopProgress(route);
  const off = new OffRouteDetector(route);
  let tf = 0;
  let tp = 0;
  let to = 0;
  let maxFix = 0;
  for (const fix of fixes) {
    const a = performance.now();
    filter.push(fix);
    const b = performance.now();
    const pos = filter.currentPosition;
    if (pos) progress.update(pos, filter.distanceM);
    const c = performance.now();
    if (pos) off.update({ position: pos, t: fix.t, accuracy: fix.accuracy }, fix.t);
    const d = performance.now();
    tf += b - a;
    tp += c - b;
    to += d - c;
    maxFix = Math.max(maxFix, d - a);
  }
  return { filter: tf, progress: tp, offRoute: to, total: tf + tp + to, maxFix };
}

describe('walk pipeline performance', () => {
  // ~7.3 km: over 60 minutes at the founder's 6.8 km/h; the first 3,600 fixes.
  const loop = syntheticLoop(2400, 1400);
  const walk = syntheticWalk(loop, { seed: 9, fixIntervalSec: 1 });
  const fixes = walk.fixes.slice(0, 3600);

  for (const [name, line] of [
    ['routed loop', loop],
    ['dense loop (5 m vertices)', densify(loop, 5)],
  ] as const) {
    it(`handles 3,600 fixes well under 1 ms each (${name})`, () => {
      run(line, fixes); // warm up
      const runs = Array.from({ length: 5 }, () => run(line, fixes)).sort(
        (a, b) => a.total - b.total,
      );
      const med = runs[2]!;
      const perFix = (ms: number) => (ms / fixes.length).toFixed(4);
      console.log(
        `BENCH ${name}: ${fixes.length} fixes, ${line.length} loop vertices; ` +
          `per fix (median of 5 runs): filter ${perFix(med.filter)} ms, progress ${perFix(med.progress)} ms, ` +
          `offRoute ${perFix(med.offRoute)} ms, total ${perFix(med.total)} ms; ` +
          `whole walk ${med.total.toFixed(1)} ms; slowest single fix ${med.maxFix.toFixed(3)} ms`,
      );
      expect(fixes.length).toBe(3600);
      expect(med.total / fixes.length).toBeLessThan(1);
    });
  }
});
