// MORE-LOOPS: which loops, by the length the router gave, can ever be in the client's +-10% window
// (after core's `trimCandidate`, which only ever shortens a loop)? Reads the raw Worker answers that
// strict-live.ts saved and prints the bands of length / bucket, with how many of each band end up
// in the window. Lengths only: no coordinates are printed.
//   pnpm --filter @offlead/pipeline exec tsx spikes/more-loops-lengths.ts [--out more-loops-before]
import { trimCandidate, withinWindow, type LoopCandidate } from '@offlead/core';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: { out: { type: 'string', default: 'more-loops-before' } },
});
const rawDir = join(
  resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  'out',
  args.out!,
  'raw',
);
// Buckets of the 20, 40 and 60 minute walks at 72 m a minute, and the walker's own target.
const TARGET_OF: Record<number, number> = { 1450: 1440, 2900: 2880, 4400: 4320 };

const bands = [0, 0.5, 0.7, 0.8, 0.85, 0.9, 1.0, 1.2, 1.5, 2, 2.5, 3, 5, Infinity];
const total = new Array<number>(bands.length - 1).fill(0);
const inWin = new Array<number>(bands.length - 1).fill(0);
let all = 0;
let windowed = 0;
let minIn = Infinity;
let maxIn = 0;
const seen = new Set<string>();
for (const file of readdirSync(rawDir)) {
  const m = /-(\d+)-\d+\.json$/.exec(file);
  if (!m) continue;
  const bucket = Number(m[1]);
  const target = TARGET_OF[bucket];
  if (!target) continue;
  const place = file.slice(0, file.length - m[0].length);
  const { candidates } = JSON.parse(readFileSync(join(rawDir, file), 'utf8')) as {
    candidates: LoopCandidate[];
  };
  for (const c of candidates) {
    const key = `${place}:${bucket}:${c.seed}`;
    if (seen.has(key)) continue;
    seen.add(key);
    all++;
    const ratio = c.distanceMeters / bucket;
    const band = bands.findIndex((b, i) => ratio >= b && ratio < bands[i + 1]!);
    total[band]!++;
    // A loop of thousands of points (the 849 km ferry) is far out of any window: skip the trim.
    const trimmed = ratio > 5 ? c.distanceMeters : trimCandidate(c).candidate.distanceMeters;
    if (withinWindow(trimmed, target)) {
      windowed++;
      inWin[band]!++;
      minIn = Math.min(minIn, ratio);
      maxIn = Math.max(maxIn, ratio);
    }
  }
}
console.log(`${all} distinct loops, ${windowed} in the window after trimming`);
console.log(`in-window loops: length / bucket from ${minIn.toFixed(3)} to ${maxIn.toFixed(3)}`);
console.log('| Length / bucket (as routed) | Loops | Share | In the window after trimming |');
console.log('| --- | --- | --- | --- |');
for (let i = 0; i < total.length; i++) {
  const hi = bands[i + 1] === Infinity ? '' : bands[i + 1]!.toFixed(2);
  console.log(
    `| ${bands[i]!.toFixed(2)} to ${hi} | ${total[i]} | ${Math.round((100 * total[i]!) / all)}% | ${inWin[i]} |`,
  );
}
