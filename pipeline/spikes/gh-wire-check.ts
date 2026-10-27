// Integration check for the Worker's GraphHopper wiring: POST /loops on a
// running Worker (wrangler dev) that points at a real local GraphHopper with
// the production config (services/graphhopper/config.yml), then check what
// came back. London starts only.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/gh-wire-check.ts \
//     [--worker http://localhost:8790] [--gh http://localhost:8991] \
//     [--start clapham-common] [--targets 2880,4320] [--out ../docs/evidence/GH-WIRE/transcript.txt]
//
// Needs: GraphHopper on --gh (profile foot_green_tuned), `wrangler dev` with
// GRAPHHOPPER_URL set to it. Exits 1 if a check fails. The transcript holds
// the requests, status lines, a table per target and the checks.
import { LoopsResponseSchema, lineLengthMeters, type LoopCandidate } from '@offlead/core';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: {
    worker: { type: 'string', default: 'http://localhost:8790' },
    gh: { type: 'string', default: 'http://localhost:8991' },
    start: { type: 'string', default: 'clapham-common' },
    targets: { type: 'string', default: '1080,1440,2880,4320' },
    count: { type: 'string', default: '8' },
    out: { type: 'string' },
  },
});

const starts = JSON.parse(readFileSync(resolve(here, 'starts.json'), 'utf8')) as {
  starts: { id: string; name: string; lat: number; lng: number }[];
};
const start = starts.starts.find((s) => s.id === args.start);
if (!start) throw new Error(`unknown start ${args.start}`);

const lines: string[] = [];
const say = (line = '') => {
  lines.push(line);
  console.log(line);
};
let failed = 0;
const check = (ok: boolean, what: string) => {
  say(`  [${ok ? 'PASS' : 'FAIL'}] ${what}`);
  if (!ok) failed++;
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

/** Where the first leg heads, in degrees clockwise from north, ~150 m out. */
function bearingAfter(candidate: LoopCandidate, metres: number): number {
  const c = candidate.coordinates;
  let walked = 0;
  for (let i = 1; i < c.length; i++) {
    walked += lineLengthMeters([c[i - 1]!, c[i]!]);
    if (walked >= metres) {
      const [lng0, lat0] = c[0]!;
      const [lng1, lat1] = c[i]!;
      const dx = (lng1 - lng0) * Math.cos((lat0 * Math.PI) / 180);
      const dy = lat1 - lat0;
      return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    }
  }
  return NaN;
}

const body = (targetMeters: number) =>
  JSON.stringify({
    start: { lat: start.lat, lng: start.lng },
    targetMeters,
    count: Number(args.count),
  });

say(`GraphHopper wiring check: ${start.name} (London)`);
say(`Worker ${args.worker}, GraphHopper ${args.gh}`);

const info = (await (await fetch(`${args.gh}/info`)).json()) as {
  version: string;
  profiles: { name: string }[];
};
say(`GraphHopper ${info.version}, profiles: ${info.profiles.map((p) => p.name).join(', ')}`);
check(
  info.profiles.some((p) => p.name === 'foot_green_tuned'),
  'the server has the foot_green_tuned profile',
);

for (const target of args.targets!.split(',').map(Number)) {
  say();
  say(`$ curl -X POST ${args.worker}/loops -H 'Origin: http://localhost:5173' \\`);
  say(`    -H 'Content-Type: application/json' --data '${body(target)}'`);
  const t0 = Date.now();
  const res = await fetch(`${args.worker}/loops`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
    body: body(target),
  });
  const ms = Date.now() - t0;
  say(`HTTP ${res.status} in ${ms} ms, content-type ${res.headers.get('content-type')}`);
  check(res.status === 200, 'status 200');
  const parsed = LoopsResponseSchema.safeParse(await res.json());
  check(parsed.success, 'the body matches LoopsResponseSchema');
  if (!parsed.success) continue;
  const candidates = parsed.data.candidates;
  say(`cached: ${parsed.data.cached}, candidates: ${candidates.length}`);
  say();
  say('  seed  heading  length m  ratio  first-leg  path%  road%  other%  ranges');
  const ratios: number[] = [];
  let withKinds = 0;
  let mixed = 0;
  let covering = 0;
  for (const c of candidates) {
    const ratio = c.distanceMeters / target;
    ratios.push(ratio);
    const kinds = c.wayKinds ?? [];
    const share = { path: 0, road: 0, other: 0 };
    let points = 0;
    for (const [from, to, kind] of kinds) {
      share[kind] += to - from;
      points += to - from;
    }
    if (kinds.length > 0) withKinds++;
    if (share.path > 0 && share.road > 0) mixed++;
    if (
      kinds.length > 0 &&
      kinds[0]![0] === 0 &&
      kinds[kinds.length - 1]![1] === c.coordinates.length - 1
    )
      covering++;
    const pct = (n: number) => (points ? ((100 * n) / points).toFixed(0) : '-').padStart(5);
    say(
      `  ${String(c.seed).padStart(4)}  ${String(Math.round((c.seed * 137.5) % 360)).padStart(7)}  ` +
        `${c.distanceMeters.toFixed(0).padStart(8)}  ${ratio.toFixed(2)}  ` +
        `${bearingAfter(c, 150).toFixed(0).padStart(8)}°  ${pct(share.path)}  ${pct(share.road)}  ${pct(share.other)}   ${kinds.length}`,
    );
  }
  const inBand = ratios.filter((r) => Math.abs(r - 1) <= 0.15).length;
  say();
  say(
    `  median length ${(median(ratios) * target).toFixed(0)} m = ${median(ratios).toFixed(2)} x the target; ${inBand} of ${ratios.length} within +-15%`,
  );
  check(candidates.length >= 3, '>= 3 candidates');
  check(withKinds === candidates.length, 'every candidate has wayKinds');
  check(mixed >= 1, 'wayKinds carry real path and road ranges (a candidate with both)');
  check(covering === candidates.length, 'wayKinds ranges run from the first to the last point');
  if (target >= 2880) {
    check(Math.abs(median(ratios) - 1) <= 0.15, 'median length within +-15% of the target');
    check(inBand >= 3, '>= 3 candidates within +-15% of the target');
  } else {
    // Short targets (GH-CAL): a round trip is a wide draw (only about 1 in 5 lands inside +-10%
    // at 15 to 20 minutes), so the median of what comes back says little. The Worker generates
    // 12 loops for 8 and returns the ones inside the window first: at least one must be there,
    // and nothing may be wildly off.
    const inWindow = ratios.filter((r) => Math.abs(r - 1) <= 0.1).length;
    say(`  ${inWindow} of ${ratios.length} within +-10% (the client's window)`);
    check(
      inWindow >= 1,
      '>= 1 candidate within +-10% of the target (the window the client judges)',
    );
    check(
      ratios.every((r) => r <= 2.5),
      'no candidate more than 2.5x the target',
    );
  }
  check(
    candidates.every((c) => lineLengthMeters(c.coordinates) > 0 && c.durationSeconds > 0),
    'lengths and durations are positive',
  );
}

// Headings: the same seed with different headings must head off differently.
say();
say('Direct GraphHopper check: one seed, four first headings (north, east, south, west)');
const direct = async (heading: number) => {
  const r = await fetch(`${args.gh}/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile: 'foot_green_tuned',
      points: [[start.lng, start.lat]],
      algorithm: 'round_trip',
      'round_trip.distance': 2160,
      'round_trip.seed': 0,
      'round_trip.points': 4,
      headings: [heading],
      'ch.disable': true,
      points_encoded: false,
      instructions: false,
    }),
  });
  const json = (await r.json()) as {
    paths: { distance: number; points: { coordinates: [number, number][] } }[];
  };
  const p = json.paths[0]!;
  return {
    seed: 0,
    distanceMeters: p.distance,
    durationSeconds: 0,
    coordinates: p.points.coordinates,
  } satisfies LoopCandidate;
};
const bearings: number[] = [];
for (const heading of [0, 90, 180, 270]) {
  const c = await direct(heading);
  const b = bearingAfter(c, 150);
  bearings.push(b);
  say(
    `  heading ${String(heading).padStart(3)}: ${c.distanceMeters.toFixed(0)} m, first leg ${b.toFixed(0)}° after 150 m`,
  );
}
// A start on a street can only leave along that street (two directions), so
// the heading picks between them and the rest of the loop follows from it.
check(
  new Set(bearings.map((b) => Math.round(b / 45))).size >= 2,
  'headings change the first leg (the start street limits it to its own two directions)',
);

say();
say(failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`);
if (args.out) writeFileSync(resolve(args.out), lines.join('\n') + '\n');
process.exit(failed === 0 ? 0 : 1);
