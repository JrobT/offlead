// Applies a parks manifest (pipeline/parks-batches.ts) to D1, a budget's worth
// of batches per run, and records progress so the next run (the next day, for
// production) carries on. Upserts only touch changed parks, so re-running a
// batch is safe and costs no writes.
//
//   pnpm --filter @offlead/pipeline parks:load -- --manifest out/parks-d1/gb/<id>/manifest.json --dry-run
//   pnpm --filter @offlead/pipeline parks:load -- --manifest … --local [--persist-to DIR]
//   pnpm --filter @offlead/pipeline parks:load -- --manifest … --remote --i-understand-this-writes-to-production
//
// Remote runs first read the day's rows written (`wrangler d1 info`), apply at
// most --max-writes (default 10k), never take the day past 60k, and keep
// --reserve (default 90k) of D1's free 100k for the app; see runBudget in
// lib/parks-load.ts and docs/evidence/PARKS/README.md.
// Each batch is charged D1_WRITES_PER_ROW (2) a row before it runs; if D1 reports
// more rows written than that, the run stops (the figure is stale).
// Progress lives in out/parks-d1/load-state.json (git-ignored). Nothing here
// prints park positions or names: wrangler's output goes to a log file.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1_WRITES_PER_ROW, sha256, type ParksManifest } from '../lib/parks-d1';
import {
  emptyState,
  emptyTarget,
  parseD1Info,
  parseLoadArgs,
  planRun,
  REMOTE_TARGET,
  runBudget,
  runsNeeded,
  utcDay,
  type LoadOptions,
  type LoadState,
} from '../lib/parks-load';

const HERE = dirname(fileURLToPath(import.meta.url));
const PIPELINE = resolve(HERE, '..');
const WORKER = resolve(PIPELINE, '..', 'apps', 'worker');
const WRANGLER = join(WORKER, 'node_modules', '.bin', 'wrangler');
const STATE_DIR = join(PIPELINE, 'out', 'parks-d1');
const DB = 'offlead';

function wranglerArgs(opts: LoadOptions, rest: string[]): string[] {
  // The production database id lives in [env.production] of apps/worker/wrangler.toml.
  return opts.target === 'remote'
    ? [...rest, '--remote', '--env', 'production']
    : [...rest, '--local', ...(opts.persistTo ? ['--persist-to', resolve(opts.persistTo)] : [])];
}

function wrangler(args: string[], log: string) {
  const res = spawnSync(WRANGLER, args, {
    cwd: WORKER,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  return { status: res.status ?? 1, stdout: res.stdout ?? '', stderr: res.stderr ?? '', log };
}

/** Wrangler's error lines without any SQL (which holds positions and names). */
function safeTail(text: string): string {
  return text
    .split('\n')
    .filter((l) => l.trim() && !/INSERT|DELETE|VALUES|osm:|os:/.test(l))
    .slice(-8)
    .map((l) => l.slice(0, 200))
    .join('\n');
}

/** Rows written according to wrangler's JSON (remote only; local reports none). */
function rowsWritten(stdout: string): number | null {
  const start = stdout.indexOf('[');
  if (start < 0) return null;
  try {
    const results = JSON.parse(stdout.slice(start)) as { meta?: { rows_written?: number } }[];
    const counts = results.map((r) => r.meta?.rows_written);
    return counts.every((n) => typeof n === 'number') ? counts.reduce((a, b) => a! + b!, 0)! : null;
  } catch {
    return null;
  }
}

async function readState(path: string): Promise<LoadState> {
  if (!existsSync(path)) return emptyState();
  const state = JSON.parse(await readFile(path, 'utf8')) as LoadState;
  if (state.version !== 1) throw new Error(`${path}: unknown state version`);
  return state;
}

async function writeState(path: string, state: LoadState) {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2) + '\n');
  await rename(tmp, path);
}

async function main() {
  const opts = parseLoadArgs(process.argv.slice(2));
  const manifestPath = resolve(opts.manifest);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ParksManifest;
  if (manifest.version !== 1 || !Array.isArray(manifest.batches)) {
    throw new Error(`${manifestPath} is not a parks manifest`);
  }
  const statePath = opts.state ? resolve(opts.state) : join(STATE_DIR, 'load-state.json');
  await mkdir(dirname(statePath), { recursive: true });
  const targetKey =
    opts.target === 'remote'
      ? REMOTE_TARGET
      : `local:${opts.persistTo ? resolve(opts.persistTo) : join(WORKER, '.wrangler', 'state')}`;
  const now = new Date();
  const today = utcDay(now);

  // One loader at a time per state file.
  const lockPath = `${statePath}.lock`;
  const lock = await open(lockPath, 'wx').catch(() => {
    throw new Error(`${lockPath} exists: another load is running (or crashed; delete it if not)`);
  });
  try {
    const state = await readState(statePath);
    const target = state.targets[targetKey] ?? emptyTarget();
    const loaderToday = target.charged[today] ?? 0;

    let usedToday: number | null = null;
    let usedNote: string;
    if (opts.target === 'local') {
      usedNote = 'local D1 has no daily limit';
    } else if (opts.writesUsedToday !== undefined) {
      usedToday = opts.writesUsedToday;
      usedNote = 'from --writes-used-today';
    } else if (opts.dryRun) {
      usedToday = 0;
      usedNote = 'NOT checked (dry run makes no calls); assumed 0';
    } else {
      // Read-only: Cloudflare's analytics for the production database.
      const info = wrangler(['d1', 'info', DB, '--env', 'production', '--json'], '');
      if (info.status !== 0) {
        throw new Error(
          `wrangler d1 info failed, so the day's writes are unknown. Refusing (fail closed).\n` +
            `${safeTail(info.stderr || info.stdout)}\n` +
            'Read "Rows written" for the last 24 h in the dashboard and pass --writes-used-today N.',
        );
      }
      usedToday = parseD1Info(info.stdout);
      usedNote = 'rows_written_24h from wrangler d1 info';
    }

    const budget = runBudget({
      target: opts.target,
      maxWrites: opts.maxWrites,
      reserve: opts.reserve,
      usedToday,
      loaderToday,
    });
    const plan = planRun(manifest, target, budget.writes);
    const doneRows = manifest.batches
      .filter((b) => plan.done.includes(b.file))
      .reduce((n, b) => n + b.rows, 0);
    const applyRows = plan.apply.reduce((n, b) => n + b.rows, 0);
    const leftRows = plan.remaining.reduce((n, b) => n + b.rows, 0);
    console.log(
      [
        `${opts.dryRun ? 'DRY RUN, ' : ''}target ${targetKey}, UTC day ${today}`,
        `manifest ${manifest.id} (${manifest.key}, filter ${manifest.filter}${manifest.base ? `, diff on ${manifest.base.manifestId}` : ', full load'}): ` +
          `${manifest.totals.parks} parks, ${manifest.batches.length} batches, ${manifest.totals.maxRowsWritten} rows written at most`,
        `rows written today: ${usedToday ?? 'n/a'} (${usedNote})`,
        ...budget.explain.map((l) => `  ${l}`),
        ...(plan.note ? [`note: ${plan.note}`] : []),
        `done before:   ${plan.done.length} batches, ${doneRows} rows`,
        `this run:      ${plan.apply.length} batches, ${applyRows} rows, at most ${plan.writes} rows written`,
        `left after:    ${plan.remaining.length} batches, ${leftRows} rows` +
          (plan.remaining.length > 0 && budget.writes >= D1_WRITES_PER_ROW
            ? ` (${runsNeeded(plan.remaining, budget.writes)} more runs at this budget)`
            : ''),
      ].join('\n'),
    );
    if (opts.dryRun) return;

    target.manifestId = manifest.id;
    target.done = plan.done;
    state.targets[targetKey] = target;
    await writeState(statePath, state);

    if (plan.apply.length === 0 && plan.remaining.length > 0) {
      console.log(
        'Nothing applied: the budget is smaller than one batch today. Try again after 00:00 UTC.',
      );
      process.exitCode = 2;
      return;
    }

    const log = join(dirname(statePath), `load-${today}.log`);
    const base = dirname(manifestPath);
    let actual: number | null = 0;
    for (const batch of plan.apply) {
      const sql = await readFile(join(base, batch.file), 'utf8');
      if (sha256(sql) !== batch.sha256)
        throw new Error(`${batch.file} does not match the manifest`);
      // Charged before it runs: a crash mid-batch still counts against today.
      const cost = batch.rows * D1_WRITES_PER_ROW;
      target.charged[today] = (target.charged[today] ?? 0) + cost;
      await writeState(statePath, state);
      const res = wrangler(
        wranglerArgs(opts, ['d1', 'execute', DB, '--command', sql, '--json', '--yes']),
        log,
      );
      await appendFile(
        log,
        `--- ${new Date().toISOString()} ${targetKey} ${manifest.id} ${batch.file} exit ${res.status}\n` +
          `${res.stdout}\n${res.stderr}\n`,
      );
      if (res.status !== 0) {
        throw new Error(
          `${batch.file} failed (wrangler exit ${res.status}); progress is saved, re-run to resume.\n` +
            `${safeTail(res.stderr || res.stdout)}\nFull output: ${log}`,
        );
      }
      const written = rowsWritten(res.stdout);
      actual = actual === null || written === null ? null : actual + written;
      target.done.push(batch.file);
      await writeState(statePath, state);
      console.log(
        `  ${batch.file} ${batch.kind} ${batch.rows} rows: ok` +
          (written === null ? '' : `, ${written} rows written`),
      );
      if (written !== null && written > cost) {
        // The charge is a worst case, so D1 writing more means D1_WRITES_PER_ROW is stale
        // (a new index on `parks`?). Stop before the day's budget is spent on a wrong figure.
        console.error(
          `${batch.file} wrote ${written} rows but was charged ${cost} (${D1_WRITES_PER_ROW} a row). ` +
            'Stopping: re-measure the cost of a park (apps/worker/test/parks-load.test.ts) before loading more.',
        );
        process.exitCode = 1;
        return;
      }
    }
    if (actual !== null && opts.target === 'remote') {
      console.log(`rows written this run (D1's count): ${actual} of ${plan.writes} charged`);
    }
    if (plan.remaining.length === 0 && target.completed?.manifestId !== manifest.id) {
      target.completed = {
        manifestId: manifest.id,
        snapshotSha256: manifest.snapshot.sha256,
        rows: manifest.snapshot.rows,
        at: now.toISOString(),
      };
      await writeState(statePath, state);
      console.log(`load complete: ${manifest.id} is the base for the next --since diff`);
    } else if (plan.remaining.length === 0) {
      console.log(`nothing to do: ${manifest.id} is already loaded`);
    } else {
      console.log(`${plan.remaining.length} batches left: run again (remote: after 00:00 UTC).`);
    }
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}

main().catch((err) => {
  console.error(`FAILED: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
