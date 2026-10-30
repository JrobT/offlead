// FEWER-EMPTY: the app's load with length-scaled top-ups, against the production Worker.
//
// The first call of each request is the saved "before" call (the same request, the same
// Worker). While fewer than 3 loops clear the usual green bar, the app tops up; this spike
// sends each top-up with the length scale the new app would send (`loopsLengthScale`, from the
// loops received so far). The production Worker has no `lengthScale` yet, so a scaled top-up is
// sent as the bucket the scale gives (`targetBucket(bucket x scale)`): the Worker then asks
// GraphHopper for 0.75 x that, which is what the new Worker asks for with the scale. A top-up
// at scale 1 is exactly the saved "before" top-up, which is reused (no request).
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/fewer-empty-adapt.ts \
//     --before fewer-empty-before --out fewer-empty-after [--dry-run] [--top-ups-60 1]
//
// Writes raw/<place>-<bucket>-<call>.json (as strict-live.ts) and scales.json, so fewer-empty.ts
// can analyse the run. Places are public landmarks, never anyone's home.
import {
  bboxOfLines,
  cellCentre,
  cellOf,
  DEFAULT_PACE,
  greenAround,
  GREEN_AROUND_RADIUS_M,
  GRID_LAT_DEG,
  GRID_LNG_DEG,
  loadAreaContext,
  LoopsResponseSchema,
  loopsLengthScale,
  minGreenShareFor,
  pickBest,
  prepareAreas,
  targetBucket,
  type AreaContext,
  type Line,
  type LoopCandidate,
  type LoopsResponse,
} from '@offlead/core';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { rankLoops } from '../../apps/web/src/features/loops/rankLoops';
import { cachedFetch } from './cached-fetch';
import { PLACES } from './strict-live-places';

const pipelineDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({
  options: {
    before: { type: 'string', default: 'fewer-empty-before' },
    out: { type: 'string', default: 'fewer-empty-after' },
    'dry-run': { type: 'boolean', default: false },
    'top-ups-60': { type: 'string', default: '1' },
    'max-requests': { type: 'string', default: '100' },
    'delay-ms': { type: 'string', default: '1100' },
    worker: {
      type: 'string',
      default: 'https://offlead-worker-production.offlead-worker.workers.dev',
    },
    origin: { type: 'string', default: 'https://offlead.pages.dev' },
  },
});
for (const v of [args.before!, args.out!]) {
  if (!/^[a-z0-9-]+$/.test(v)) throw new Error('folder names only');
}
const beforeRaw = join(pipelineDir, 'out', args.before!, 'raw');
const outDir = join(pipelineDir, 'out', args.out!);
const rawDir = join(outDir, 'raw');
mkdirSync(rawDir, { recursive: true });
const DRY = args['dry-run'] === true;
const MAX_REQUESTS = Number(args['max-requests']);
const DELAY_MS = Math.max(1000, Number(args['delay-ms']));
const WORKER = args.worker!.replace(/\/+$/, '');
const TARGET_MINUTES = [20, 40, 60];
const FAR_OFF_RATIO = 3;
const callsFor = (targetMeters: number) =>
  targetMeters <= 45 * 72 ? 3 : 1 + Number(args['top-ups-60']);

const tileCache = cachedFetch({
  cacheDir: join(pipelineDir, 'out', 'tile-cache'),
  fixtureDirs: [],
});
async function areaFor(
  cell: { x: number; y: number },
  pool: LoopCandidate[],
): Promise<AreaContext> {
  const lines: Line[] = [
    [
      [cell.x * GRID_LNG_DEG, cell.y * GRID_LAT_DEG],
      [(cell.x + 1) * GRID_LNG_DEG, (cell.y + 1) * GRID_LAT_DEG],
    ],
    ...pool.map((c) => c.coordinates as Line),
  ];
  return loadAreaContext(bboxOfLines(lines, 100), {
    fetch: tileCache.fetch,
    timeoutMs: 20_000,
    cache: false,
  });
}

let httpRequests = 0;
let lastAt = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function post(body: object): Promise<LoopsResponse | null> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (httpRequests >= MAX_REQUESTS) throw new Error(`stopped at ${MAX_REQUESTS} requests`);
    const wait = lastAt + DELAY_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    httpRequests++;
    let res: Response;
    try {
      res = await fetch(`${WORKER}/loops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: args.origin! },
        body: JSON.stringify(body),
      });
    } catch {
      continue;
    }
    const text = await res.text();
    if (res.status === 429 || res.status === 503) {
      await sleep(Math.min(90_000, 15_000 * attempt));
      continue;
    }
    if (!res.ok) {
      console.warn(`  HTTP ${res.status} ${text.slice(0, 120)}`);
      return null;
    }
    return LoopsResponseSchema.parse(JSON.parse(text));
  }
  return null;
}

interface CallMeta {
  call: number;
  /** The scale asked for, and the one the bucket gave (sent bucket / bucket). */
  scale: number;
  effective: number;
  reused: boolean;
}
const scales: Record<string, CallMeta[]> = existsSync(join(outDir, 'scales.json'))
  ? JSON.parse(readFileSync(join(outDir, 'scales.json'), 'utf8'))
  : {};
let wouldFetch = 0;

for (const place of PLACES) {
  for (const targetMin of TARGET_MINUTES) {
    const targetMeters = targetMin * DEFAULT_PACE.metresPerMinute;
    const bucket = targetBucket(targetMeters);
    const cell = cellOf(place);
    const key = `${place.id}-${bucket}`;
    const metas: CallMeta[] = [];
    const seeds = new Set<number>();
    const pool: LoopCandidate[] = [];
    /** Each candidate's call scale, to undo it when estimating the next. */
    const scaleOf = new Map<number, number>();
    let allUnscaled = true;
    let note = '';
    for (let call = 0; call < callsFor(targetMeters); call++) {
      const out = join(rawDir, `${key}-${call}.json`);
      let reply: LoopsResponse | null = null;
      let meta: CallMeta;
      if (call === 0) {
        reply = LoopsResponseSchema.parse(
          JSON.parse(readFileSync(join(beforeRaw, `${key}-0.json`), 'utf8')),
        );
        copyFileSync(join(beforeRaw, `${key}-0.json`), out);
        meta = { call, scale: 1, effective: 1, reused: true };
      } else {
        const area = await areaFor(cell, pool);
        const ranked = rankLoops({
          candidates: pool,
          targetMeters,
          start: cellCentre(cell),
          area,
          recentTracks: [],
          favouriteIds: [],
          shown: [],
          pace: DEFAULT_PACE,
          now: Date.UTC(2026, 9, 30),
        });
        // The new bar: green round the square lowers it, the usual bar still decides the stop.
        const around = greenAround(
          prepareAreas(area.green),
          cellCentre(cell),
          GREEN_AROUND_RADIUS_M,
        );
        const picks = pickBest(ranked.scored, 3, {
          minGreenShare: minGreenShareFor(targetMeters, around),
        }).picks;
        const usual = minGreenShareFor(targetMeters);
        if (picks.filter((p) => p.metrics.greenShare >= usual).length >= 3) break;
        const scale = loopsLengthScale(
          ranked.scored.map((s) => ({
            ratio: s.metrics.distanceMeters / targetMeters,
            scale: scaleOf.get(s.candidate.seed) ?? 1,
          })),
        );
        const sent = targetBucket(bucket * scale);
        const effective = sent / bucket;
        const reusable =
          scale === 1 && allUnscaled && existsSync(join(beforeRaw, `${key}-${call}.json`));
        if (reusable) {
          reply = LoopsResponseSchema.parse(
            JSON.parse(readFileSync(join(beforeRaw, `${key}-${call}.json`), 'utf8')),
          );
          copyFileSync(join(beforeRaw, `${key}-${call}.json`), out);
          meta = { call, scale, effective: 1, reused: true };
        } else if (existsSync(out)) {
          reply = LoopsResponseSchema.parse(JSON.parse(readFileSync(out, 'utf8')));
          meta = scales[key]?.[call] ?? { call, scale, effective, reused: false };
        } else {
          wouldFetch++;
          note += ` call ${call} at ${scale} (bucket ${sent})`;
          if (DRY) break;
          reply = await post({
            cell,
            targetMeters: sent,
            requestId: crypto.randomUUID(),
            excludeSeeds: [...seeds].sort((a, b) => a - b),
          });
          if (!reply) break;
          writeFileSync(out, JSON.stringify(reply));
          meta = { call, scale, effective, reused: false };
        }
        if (scale !== 1) allUnscaled = false;
      }
      metas.push(meta);
      for (const c of reply.candidates) seeds.add(c.seed);
      for (const s of reply.emptySeeds ?? []) seeds.add(s);
      const have = new Set(pool.map((c) => c.seed));
      for (const c of reply.candidates) {
        if (have.has(c.seed) || c.distanceMeters > FAR_OFF_RATIO * targetMeters) continue;
        pool.push(c);
        scaleOf.set(c.seed, meta.effective);
      }
    }
    scales[key] = metas;
    console.log(
      `${place.name} ${targetMin}: ${metas.map((m) => (m.reused ? 'r' : m.effective.toFixed(2))).join(' ')}${note}`,
    );
    writeFileSync(join(outDir, 'scales.json'), JSON.stringify(scales, null, 1));
  }
}
console.log(`Worker requests: ${httpRequests}${DRY ? `; would fetch ${wouldFetch}` : ''}`);
