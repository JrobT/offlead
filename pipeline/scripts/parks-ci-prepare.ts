// The weekly parks refresh's first half (.github/workflows/dog-data.yml, job
// `build`; decision 56): picks the manifest the production D1 loads next and
// writes its path to out/parks-d1/next-manifest.txt for the `parks` job.
//
//   pnpm --filter @offlead/pipeline exec tsx scripts/parks-ci-prepare.ts [--country gb] [--input green.geojsonseq]
//
// Reads out/parks-d1/load-state.json and the manifest folders next to it (last
// week's `parks-state` artifact, if there is one) and, by nextParksStep:
//   - continue  a part-loaded manifest (last week ran out of budget): no new build;
//   - diff      `parks-batches --since <last completed manifest>` (the usual week);
//   - full      a full manifest, when there is no usable base (first run, or the
//               artifact expired). Unchanged parks write 0 rows, but the loader
//               budgets 2 a park, so it takes several weeks at 8,000 a run.
// Then it deletes every other manifest folder, so the artifact stays small.
// Prints counts and ids only: the manifest folders hold park positions and names.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REMOTE_TARGET, nextParksStep, type LoadState } from '../lib/parks-load';

const PIPELINE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_DIR = join(PIPELINE, 'out', 'parks-d1');
const TSX = join(PIPELINE, 'node_modules', '.bin', 'tsx');

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const i = args.indexOf('--country');
  const country = i >= 0 ? args[i + 1] : 'gb';
  if (!country || !/^[a-z]{2}$/.test(country)) throw new Error('--country must be like gb');
  // For local rehearsals only: another build's green.geojsonseq (CI uses out/work/<country>/).
  const j = args.indexOf('--input');
  const input = j >= 0 && args[j + 1] ? ['--input', resolve(args[j + 1]!)] : [];

  const keyDir = join(STATE_DIR, country);
  const manifestPath = (id: string) => join(keyDir, id, 'manifest.json');
  const statePath = join(STATE_DIR, 'load-state.json');
  const state = existsSync(statePath)
    ? (JSON.parse(await readFile(statePath, 'utf8')) as LoadState)
    : null;
  if (state && state.version !== 1) throw new Error(`${statePath}: unknown state version`);

  const step = nextParksStep(state, (id) => existsSync(manifestPath(id)));
  let nextId: string;
  if (step.kind === 'continue') {
    console.log(`continue manifest ${step.manifestId}: last run did not finish it`);
    nextId = step.manifestId;
  } else {
    const since = step.kind === 'diff' ? ['--since', manifestPath(step.baseId)] : [];
    console.log(
      step.kind === 'diff'
        ? `diff on the last completed manifest ${step.baseId}`
        : `full manifest: ${step.reason}`,
    );
    const res = spawnSync(TSX, ['parks-batches.ts', '--country', country, ...input, ...since], {
      cwd: PIPELINE,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    process.stdout.write(res.stdout ?? '');
    if (res.status !== 0) throw new Error(`parks-batches failed (exit ${res.status})`);
    const id = /^manifest ([0-9a-f]+): /m.exec(res.stdout ?? '')?.[1];
    if (!id || !existsSync(manifestPath(id))) throw new Error('parks-batches printed no manifest');
    nextId = id;
  }

  // Keep the manifest to load and the last completed one (the base if this one's files go missing).
  const keep = new Set([nextId, state?.targets[REMOTE_TARGET]?.completed?.manifestId]);
  for (const entry of existsSync(keyDir) ? await readdir(keyDir) : []) {
    if (!keep.has(entry)) await rm(join(keyDir, entry), { recursive: true, force: true });
  }
  const rel = `out/parks-d1/${country}/${nextId}/manifest.json`;
  await writeFile(join(STATE_DIR, 'next-manifest.txt'), rel + '\n');
  console.log(`next manifest: ${rel}`);
}

main().catch((err) => {
  console.error(`FAILED: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
