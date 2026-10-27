// Distance-accuracy scenarios for the track filter (tests and evidence only;
// not exported from the package). Each scenario walks a known synthetic
// path with one family of GPS problems, so a filter tuned to one fault shape
// is tested against the others too:
//
// - excursions: 150 m spikes and 59 km/h jumps into 20–50 m excursions (the
//   shape the excursion undo targets), drift, stops and a gap;
// - detours with spikes: a walk with dog detours and cul-de-sacs (20–45 m out
//   and back the same way) and 8–15 m single-fix spikes;
// - detours with excursions: the same detours with the excursion faults;
// - wrong way: U-turns, retracing up to 120 m, with the excursion faults;
// - bursts: fixes 0.2 s apart for 5 s every minute, with the excursion faults;
// - drift and café stops: 6 m correlated drift (τ 60 s) and two 5-minute stops;
// - long gap: a 141 s stretch of 22–35 m fixes around a curve (bridging).
//
// `packages/core` `pnpm evidence:accuracy` writes the CSV and the summary to
// docs/evidence/CORE-W2/.
import { lineLengthMeters } from './geometry';
import type { Line } from './geo';
import {
  at,
  rawDistanceM,
  syntheticLoop,
  syntheticWalk,
  type SyntheticWalkOptions,
} from './syntheticWalk';
import { filterTrack, type TrackFilterOptions } from './trackFilter';

/** A path from legs given in metres, starting at the origin. */
export function pathFromLegs(legs: readonly [number, number][]): Line {
  let x = 0;
  let y = 0;
  const out: Line = [at(0, 0)];
  for (const [dx, dy] of legs) {
    x += dx;
    y += dy;
    out.push(at(x, y));
  }
  return out;
}

/** ~1.6 km east with a dog detour or cul-de-sac (20–45 m out and back) every 120–200 m. */
export function detourPath(seed: number): Line {
  let s = seed * 9301 + 49297;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  const legs: [number, number][] = [];
  for (let i = 0; i < 9; i++) {
    legs.push([120 + 80 * rnd(), 0]);
    const out = (20 + 25 * rnd()) * (rnd() < 0.5 ? 1 : -1);
    legs.push([0, out], [0, -out]);
  }
  legs.push([150, 0]);
  return pathFromLegs(legs);
}

/** Out, back the wrong way, and on again: U-turns retracing 60–120 m. */
export const U_TURN_PATH = pathFromLegs([
  [300, 0],
  [-120, 0],
  [400, 0],
  [0, 200],
  [0, -60],
  [0, 300],
  [-250, 0],
  [100, 0],
  [-400, 0],
]);

/** 300 m east, a half circle of 80 m radius (251 m), 300 m west. */
export function curvePath(): Line {
  const out: Line = [at(0, 0)];
  for (let i = 0; i <= 36; i++) {
    const a = -Math.PI / 2 + (i / 36) * Math.PI;
    out.push(at(300 + 80 * Math.cos(a), 80 + 80 * Math.sin(a)));
  }
  out.push(at(0, 160));
  return out;
}

export interface Scenario {
  name: string;
  seeds: number;
  path: (seed: number) => Line;
  walk: (seed: number) => SyntheticWalkOptions;
  filter?: TrackFilterOptions;
}

const LOOP = syntheticLoop();

export const SCENARIOS: Scenario[] = [
  {
    name: 'excursions',
    seeds: 24,
    path: () => LOOP,
    walk: () => ({
      stops: [
        [600, 60],
        [1500, 120],
      ],
      gaps: [[900, 9]],
    }),
  },
  {
    name: 'detours-spikes',
    seeds: 24,
    path: detourPath,
    walk: () => ({
      speedMps: 1.4,
      jumpEverySec: 0,
      spikeEverySec: 40,
      spikeOffsetM: [8, 15],
      spikeHonestShare: 0,
    }),
  },
  { name: 'detours-excursions', seeds: 24, path: detourPath, walk: () => ({ speedMps: 1.4 }) },
  { name: 'wrong-way-u-turns', seeds: 12, path: () => U_TURN_PATH, walk: () => ({}) },
  { name: 'bursts', seeds: 12, path: () => LOOP, walk: () => ({ burstEverySec: 60 }) },
  {
    name: 'drift-cafe-stops',
    seeds: 12,
    path: () => LOOP,
    walk: () => ({
      driftSigmaM: 6,
      spikeEverySec: 0,
      jumpEverySec: 0,
      stops: [
        [600, 300],
        [1500, 300],
      ],
    }),
  },
  {
    name: 'long-gap-bridged',
    seeds: 12,
    path: () => curvePath(),
    // The curve starts ~159 s in at 1.89 m/s; 141 s of poor fixes covers it.
    walk: () => ({ spikeEverySec: 0, jumpEverySec: 0, poorStretches: [[160, 141]] }),
  },
  {
    name: 'long-gap-not-bridged',
    seeds: 12,
    path: () => curvePath(),
    walk: () => ({ spikeEverySec: 0, jumpEverySec: 0, poorStretches: [[160, 141]] }),
    filter: { bridgeAfterSec: Infinity },
  },
];

export interface AccuracyRow {
  scenario: string;
  seed: number;
  trueM: number;
  rawM: number;
  cleanM: number;
  errorPct: number;
  movingTrueSec: number;
  movingCleanSec: number;
  counts: Record<string, number>;
}

export function runScenario(s: Scenario): AccuracyRow[] {
  const rows: AccuracyRow[] = [];
  for (let seed = 1; seed <= s.seeds; seed++) {
    const path = s.path(seed);
    const w = syntheticWalk(path, { seed, ...s.walk(seed) });
    const r = filterTrack(w.fixes, s.filter);
    const trueM = lineLengthMeters(path);
    rows.push({
      scenario: s.name,
      seed,
      trueM,
      rawM: rawDistanceM(w.fixes),
      cleanM: r.distanceM,
      errorPct: (r.distanceM / trueM - 1) * 100,
      movingTrueSec: w.movingSec,
      movingCleanSec: r.movingSec,
      counts: { ...r.counts },
    });
  }
  return rows;
}

export interface ScenarioSummary {
  scenario: string;
  walks: number;
  rawErrorPct: number;
  meanAbsErrorPct: number;
  worstOverPct: number;
  worstUnderPct: number;
  movingErrorSec: number;
}

export function summarise(rows: readonly AccuracyRow[]): ScenarioSummary {
  const errs = rows.map((r) => r.errorPct);
  return {
    scenario: rows[0]?.scenario ?? '',
    walks: rows.length,
    rawErrorPct: rows.reduce((s, r) => s + (r.rawM / r.trueM - 1) * 100, 0) / rows.length,
    meanAbsErrorPct: errs.reduce((s, e) => s + Math.abs(e), 0) / rows.length,
    worstOverPct: Math.max(0, ...errs),
    worstUnderPct: Math.min(0, ...errs),
    movingErrorSec:
      rows.reduce((s, r) => s + Math.abs(r.movingCleanSec - r.movingTrueSec), 0) / rows.length,
  };
}

const COUNT_KEYS = [
  'accepted',
  'bridged',
  'droppedAccuracy',
  'droppedSpeed',
  'droppedJump',
  'droppedExcursion',
  'droppedStartup',
  'reanchors',
] as const;

export function toCsv(rows: readonly AccuracyRow[]): string {
  const head = [
    'scenario',
    'seed',
    'true_m',
    'raw_m',
    'clean_m',
    'clean_error_pct',
    'moving_true_s',
    'moving_clean_s',
    ...COUNT_KEYS,
  ];
  const lines = rows.map((r) =>
    [
      r.scenario,
      r.seed,
      r.trueM.toFixed(0),
      r.rawM.toFixed(0),
      r.cleanM.toFixed(0),
      r.errorPct.toFixed(2),
      r.movingTrueSec.toFixed(0),
      r.movingCleanSec.toFixed(0),
      ...COUNT_KEYS.map((k) => r.counts[k] ?? 0),
    ].join(','),
  );
  return [head.join(','), ...lines].join('\n') + '\n';
}

export function summaryTable(summaries: readonly ScenarioSummary[]): string {
  const head =
    '| Scenario | Walks | Raw error (mean) | Cleaned, mean abs. error | Worst over | Worst under | Moving time, mean abs. error |\n' +
    '| --- | --: | --: | --: | --: | --: | --: |';
  const lines = summaries.map(
    (s) =>
      `| ${s.scenario} | ${s.walks} | +${s.rawErrorPct.toFixed(0)}% | ${s.meanAbsErrorPct.toFixed(2)}% | +${s.worstOverPct.toFixed(2)}% | ${s.worstUnderPct.toFixed(2)}% | ${s.movingErrorSec.toFixed(0)} s |`,
  );
  return [head, ...lines].join('\n') + '\n';
}
