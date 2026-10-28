// C7: replays Checkpoint C's brisk sequence (17 actions: 10 loads and 7
// shuffles, a try every 10 s, its shuffle 5 s later) against a local Worker
// with the real per-minute binding, and counts the actions that would show
// "Busy morning" (their first call refused). Each action makes as many calls
// as it did on the phone (a 20-minute load or shuffle 3, a 60-minute one 2,
// a 40-minute one 1).
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/c7-limit-replay.ts \
//     --worker http://localhost:8793 --starts out/starts-home.json --mode ids|calls
//
// --mode calls: every call charged (no request id, the app before C7);
// --mode ids: one request id per action (the app after C7). Each run uses its
// own client address, so the two runs do not share a counter. Aggregates only.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: {
    worker: { type: 'string', default: 'http://localhost:8793' },
    starts: { type: 'string', default: 'spikes/gh-cal-starts.json' },
    mode: { type: 'string', default: 'ids' },
    spacing: { type: 'string', default: '10' },
  },
});
const start = (
  JSON.parse(readFileSync(resolve(here, '..', args.starts!), 'utf8')) as {
    starts: { lat: number; lng: number }[];
  }
).starts[0]!;

type Action = { min: number; kind: 'load' | 'shuffle' };
const tries: [number, boolean][] = [
  [40, true],
  [20, true],
  [60, true],
  [40, true],
  [20, true],
  [60, true],
  [40, false],
  [20, false],
  [60, false],
  [40, true],
];
const callsFor = (min: number) => (min === 20 ? 3 : min === 60 ? 2 : 1);
const ip = `198.51.100.${Math.floor(Math.random() * 200) + 20}`;
const installHash = randomUUID().replace(/-/g, '').padEnd(64, '0');

async function call(min: number, requestId: string | undefined, exclude: number[]) {
  const res = await fetch(`${args.worker}/loops`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5179',
      'cf-connecting-ip': ip,
    },
    body: JSON.stringify({
      start: { lat: start.lat, lng: start.lng },
      targetMeters: min * 72,
      installHash,
      ...(requestId ? { requestId } : {}),
      ...(exclude.length ? { excludeSeeds: exclude } : {}),
    }),
  });
  const body = (await res.json()) as { candidates?: { seed: number }[] };
  return { status: res.status, seeds: (body.candidates ?? []).map((c) => c.seed) };
}

const seen = new Map<number, number[]>();
let busy = 0;
let topUpRefused = 0;
let calls = 0;
const t0 = Date.now();
async function act(a: Action) {
  const requestId = args.mode === 'ids' ? randomUUID() : undefined;
  const received = a.kind === 'shuffle' ? [...(seen.get(a.min) ?? [])] : [];
  for (let i = 0; i < callsFor(a.min); i++) {
    calls++;
    const r = await call(a.min, requestId, received);
    if (r.status === 429) {
      if (i === 0) busy++;
      else topUpRefused++;
      return `${a.min} ${a.kind}: ${i === 0 ? 'busy' : 'top-up refused'}`;
    }
    received.push(...r.seeds);
  }
  seen.set(a.min, received);
  return `${a.min} ${a.kind}: ok`;
}

const at = (s: number) =>
  new Promise((r) => setTimeout(r, Math.max(0, t0 + s * 1000 - Date.now())));
const spacing = Number(args.spacing);
let actions = 0;
for (const [i, [min, shuffle]] of tries.entries()) {
  await at(i * spacing);
  console.error(`t=${Math.round((Date.now() - t0) / 1000)}s ${await act({ min, kind: 'load' })}`);
  actions++;
  if (shuffle) {
    await at(i * spacing + spacing / 2);
    console.error(
      `t=${Math.round((Date.now() - t0) / 1000)}s ${await act({ min, kind: 'shuffle' })}`,
    );
    actions++;
  }
}
console.log(
  `mode ${args.mode}: ${actions} actions, ${calls} calls, busy ${busy} of ${actions}, top-ups refused ${topUpRefused}`,
);
