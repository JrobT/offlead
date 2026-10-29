// Bytes written to IndexedDB per draft save on a 60-minute synthetic walk (walking review S10).
// Every `put`/`add` the database receives is measured as the JSON length of its rows (a close
// proxy for the structured clone IndexedDB writes). Runs only with MEASURE_SAVES=1, and then
// writes docs/evidence/WALKDATA/save-bytes.json; the normal suite has a cheaper bound in
// WalkRecorder.test.ts.
//   MEASURE_SAVES=1 MEASURE_LABEL=after pnpm --filter @offlead/web exec vitest run saveBytes
import { decodePolyline, lineLengthMeters, type Loop, type TrackPoint } from '@offlead/core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { syntheticWalk } from '../../../../../packages/core/src/syntheticWalk';
import { OffleadDB } from '../../lib/db/schema';
import { finishWalk } from '../summary/finishWalk';
import { LONDON_START, makeLoops } from '../loops/fixtures';
import {
  NATIVE_SAVE_EVERY_MS,
  SAVE_EVERY_MS,
  WalkRecorder,
  type RecorderGeo,
} from './WalkRecorder';

const MEASURE = process.env.MEASURE_SAVES === '1';
const LABEL = process.env.MEASURE_LABEL ?? 'after';
/** Vitest runs from apps/web. */
const OUT = resolve(process.cwd(), '../../docs/evidence/WALKDATA');

/** Counts the bytes of every row written, in order. */
export function meterWrites(db: OffleadDB): { bytes: () => number; rows: () => number } {
  let bytes = 0;
  let rows = 0;
  db.use({
    stack: 'dbcore',
    name: 'meter',
    create: (down) => ({
      ...down,
      table: (name) => {
        const table = down.table(name);
        return {
          ...table,
          mutate: (req) => {
            if (req.type === 'add' || req.type === 'put') {
              rows += req.values.length;
              for (const value of req.values) bytes += JSON.stringify(value).length;
            }
            return table.mutate(req);
          },
        };
      },
    }),
  });
  return { bytes: () => bytes, rows: () => rows };
}

interface SaveRun {
  platform: 'web' | 'android';
  cadenceMs: number;
  fixes: number;
  saves: number;
  firstBytes: number;
  medianBytes: number;
  maxBytes: number;
  lastBytes: number;
  totalBytes: number;
  finishBytes: number;
}

async function run(platform: 'web' | 'android', minutes: number): Promise<SaveRun> {
  const cadenceMs = platform === 'web' ? SAVE_EVERY_MS : NATIVE_SAVE_EVERY_MS;
  const loop: Loop = makeLoops({
    goal: { kind: 'time', minutes },
    start: LONDON_START,
    startSource: 'gps',
  })[0]!;
  const line = decodePolyline(loop.geometry);
  const walk = syntheticWalk(line, { speedMps: lineLengthMeters(line) / (minutes * 60) });
  const db = new OffleadDB(`save-bytes-${platform}-${Math.random()}`);
  const meter = meterWrites(db);
  const clock = { now: walk.fixes[0]!.t - 1_000 };
  let onPoint: (fix: TrackPoint) => void = () => {};
  const geo: RecorderGeo = {
    requestPermission: async () => 'granted',
    permission: async () => 'granted',
    watch: (async (_o: unknown, point: (fix: TrackPoint) => void) => {
      onPoint = point;
      return async () => {};
    }) as unknown as RecorderGeo['watch'],
    journal: { list: async () => [], read: async () => [], clear: async () => {} },
    updateNotification: async () => {},
    recordingStatus: async () => ({ recording: false }),
    locationEnabled: async () => true,
  };
  const recorder = new WalkRecorder(
    { loop, line, start: LONDON_START },
    {
      db,
      geo,
      now: () => clock.now,
      prefetch: async () => {},
      finish: (id, endedAt) => finishWalk(id, endedAt, db),
      saveEveryMs: cadenceMs,
    },
  );
  await recorder.start();
  const perSave: number[] = [];
  for (const fix of walk.fixes) {
    clock.now = Math.max(clock.now, fix.t);
    const before = meter.bytes();
    onPoint(fix);
    await recorder.settled();
    const written = meter.bytes() - before;
    if (written > 0) perSave.push(written);
  }
  const beforeFinish = meter.bytes();
  await recorder.end();
  const finishBytes = meter.bytes() - beforeFinish;
  db.close();
  const sorted = [...perSave].sort((a, b) => a - b);
  return {
    platform,
    cadenceMs,
    fixes: walk.fixes.length,
    saves: perSave.length,
    firstBytes: perSave[0] ?? 0,
    medianBytes: sorted[Math.floor(sorted.length / 2)] ?? 0,
    maxBytes: sorted.at(-1) ?? 0,
    lastBytes: perSave.at(-1) ?? 0,
    totalBytes: perSave.reduce((a, b) => a + b, 0),
    finishBytes,
  };
}

describe.runIf(MEASURE)('bytes written per draft save, 60-minute synthetic walk', () => {
  it('measures web (5 s) and Android (30 s) cadences', async () => {
    const runs = [await run('web', 60), await run('android', 60)];
    for (const r of runs) expect(r.saves).toBeGreaterThan(0);
    mkdirSync(OUT, { recursive: true });
    const file = resolve(OUT, 'save-bytes.json');
    let previous: Record<string, unknown> = {};
    try {
      previous = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch {
      // first run
    }
    writeFileSync(file, `${JSON.stringify({ ...previous, [LABEL]: runs }, null, 2)}\n`);
    console.table(runs);
  }, 600_000);
});
