// The loader's decisions, kept pure so they can be tested without D1 or
// wrangler: argument checks, the day's write budget, and which batches a run
// applies. pipeline/scripts/load-parks.ts does the file and process work.
import { D1_WRITES_PER_ROW, type ManifestBatch, type ParksManifest } from './parks-d1';

/** D1 Free: rows written a day, reset at 00:00 UTC. Past it D1 refuses writes (no bill). */
export const D1_FREE_WRITES_PER_DAY = 100_000;

/**
 * What the app itself may write in a day, kept free for it by default.
 * apps/worker/test/spend.test.ts fails if the endpoints' global caps add up to
 * more than 90k (87.4k today, docs/audits/spend.md), so a load that stays
 * under 100k − 90k can't take the app down even if every cap is hit that day.
 */
export const DEFAULT_RESERVE = 90_000;

/** The lowest reserve the loader accepts, whatever the flag says. */
export const MIN_RESERVE = 20_000;

/**
 * Default cap per run, in D1 rows written (worst case, D1_WRITES_PER_ROW = 2 a
 * park: 5,000 parks). It is the margin the app's caps leave (100k − 90k), so
 * it is also the per-day ceiling the runbook gives for a load on a day of full
 * traffic (docs/runbook.md, "Loading parks").
 */
export const DEFAULT_MAX_WRITES = 10_000;

/**
 * The day's total the loader never goes past, whatever the flags: rows
 * written in the last 24 h plus this run's worst case must stay under it
 * (Worker review 2026-10-28, must-fix 2: a D1 write failure stopped routing,
 * and the app's caps can use about 87k a day).
 */
export const LOAD_CEILING = 60_000;

export const PRODUCTION_FLAG = '--i-understand-this-writes-to-production';

export interface LoadOptions {
  manifest: string;
  target: 'local' | 'remote';
  dryRun: boolean;
  /** Most D1 rows written this run (worst case, D1_WRITES_PER_ROW a row). */
  maxWrites: number;
  /** D1 rows written a day left to the app. */
  reserve: number;
  /** Local only: wrangler's --persist-to. */
  persistTo?: string;
  /** Remote only: rows written today, from the dashboard, when `wrangler d1 info` can't say. */
  writesUsedToday?: number;
  state?: string;
}

const USAGE = `usage: load-parks --manifest <manifest.json> [--local | --remote ${PRODUCTION_FLAG}]
       [--dry-run] [--max-writes N] [--reserve N] [--persist-to DIR] [--writes-used-today N] [--state FILE]`;

function intArg(name: string, raw: string | undefined, min: number, max: number): number {
  const n = Number(raw);
  if (raw === undefined || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`--${name} must be a whole number from ${min} to ${max} (got "${raw}")`);
  }
  return n;
}

const FLAGS = new Set(['--local', '--remote', '--dry-run', PRODUCTION_FLAG]);
const VALUED = new Set([
  '--manifest',
  '--max-writes',
  '--reserve',
  '--persist-to',
  '--writes-used-today',
  '--state',
]);

/** Parses the loader's arguments. Throws (with usage) on anything unsafe or unknown. */
export function parseLoadArgs(argv: readonly string[]): LoadOptions {
  const args = argv.filter((a) => a !== '--');
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (FLAGS.has(a)) flags.add(a);
    else if (VALUED.has(a)) {
      const v = args[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value\n${USAGE}`);
      values.set(a, v);
      i++;
    } else throw new Error(`unknown argument "${a}"\n${USAGE}`);
  }
  const manifest = values.get('--manifest');
  if (!manifest) throw new Error(`--manifest is required\n${USAGE}`);
  if (flags.has('--local') && flags.has('--remote')) {
    throw new Error('give --local or --remote, not both');
  }
  const target = flags.has('--remote') ? 'remote' : 'local';
  if (target === 'remote' && !flags.has(PRODUCTION_FLAG)) {
    throw new Error(
      `--remote writes to the PRODUCTION D1. Refusing without ${PRODUCTION_FLAG}.\n` +
        'Run it with --local first, and read docs/evidence/PARKS/README.md.',
    );
  }
  if (target === 'local' && flags.has(PRODUCTION_FLAG)) {
    throw new Error(`${PRODUCTION_FLAG} only goes with --remote`);
  }
  if (target === 'remote' && values.has('--persist-to')) {
    throw new Error('--persist-to is for --local only');
  }
  if (target === 'local' && values.has('--writes-used-today')) {
    throw new Error('--writes-used-today is for --remote only');
  }
  const opts: LoadOptions = {
    manifest,
    target,
    dryRun: flags.has('--dry-run'),
    maxWrites: values.has('--max-writes')
      ? intArg('max-writes', values.get('--max-writes'), D1_WRITES_PER_ROW, LOAD_CEILING)
      : DEFAULT_MAX_WRITES,
    reserve: values.has('--reserve')
      ? intArg('reserve', values.get('--reserve'), MIN_RESERVE, D1_FREE_WRITES_PER_DAY)
      : DEFAULT_RESERVE,
  };
  if (values.has('--persist-to')) opts.persistTo = values.get('--persist-to')!;
  if (values.has('--state')) opts.state = values.get('--state')!;
  if (values.has('--writes-used-today')) {
    opts.writesUsedToday = intArg(
      'writes-used-today',
      values.get('--writes-used-today'),
      0,
      10 * D1_FREE_WRITES_PER_DAY,
    );
  }
  return opts;
}

/**
 * `rows_written_24h` from `wrangler d1 info <db> --json`: the database's rows
 * written over the last 24 hours (Cloudflare's GraphQL analytics, by hour).
 * That window always covers today since 00:00 UTC, so it never undercounts
 * today. Throws when the field is missing, so the loader fails closed.
 */
export function parseD1Info(stdout: string): number {
  const start = stdout.indexOf('{');
  if (start < 0) throw new Error('wrangler d1 info printed no JSON');
  const info = JSON.parse(stdout.slice(start)) as Record<string, unknown>;
  const n = info['rows_written_24h'];
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
    throw new Error('wrangler d1 info has no rows_written_24h (analytics unavailable?)');
  }
  return n;
}

export interface TargetState {
  /** The manifest being loaded. */
  manifestId: string | null;
  /** Its batches already applied, by file name. */
  done: string[];
  /** Worst-case rows written charged by this loader, per UTC day (YYYY-MM-DD). */
  charged: Record<string, number>;
  /** The last manifest loaded to the end: a weekly diff must be built on its snapshot. */
  completed: { manifestId: string; snapshotSha256: string; rows: number; at: string } | null;
}

export interface LoadState {
  version: 1;
  targets: Record<string, TargetState>;
}

export const emptyState = (): LoadState => ({ version: 1, targets: {} });

export const emptyTarget = (): TargetState => ({
  manifestId: null,
  done: [],
  charged: {},
  completed: null,
});

export const utcDay = (now: Date) => now.toISOString().slice(0, 10);

export interface Budget {
  /** Worst-case rows written this run may use. */
  writes: number;
  /** One line per term, for the log. */
  explain: string[];
}

/**
 * The run's budget in D1 rows written.
 *
 * Remote: the least of `maxWrites`, 100k − reserve − used, and
 * LOAD_CEILING − used, where used = rows written in the last 24 h + this
 * loader's own charges today (counted twice when analytics already include
 * them: on purpose, analytics lag). Local D1 has no daily limit, so
 * only `maxWrites` applies, which keeps local runs a rehearsal of remote ones.
 */
export function runBudget(input: {
  target: 'local' | 'remote';
  maxWrites: number;
  reserve: number;
  usedToday: number | null;
  loaderToday: number;
}): Budget {
  const { target, maxWrites, reserve, usedToday, loaderToday } = input;
  if (target === 'local') {
    return { writes: maxWrites, explain: [`local D1: --max-writes ${maxWrites}`] };
  }
  if (usedToday === null) throw new Error('remote runs need the day’s rows written');
  const used = usedToday + loaderToday;
  const headroom = D1_FREE_WRITES_PER_DAY - reserve - used;
  const underCeiling = LOAD_CEILING - used;
  const writes = Math.max(0, Math.min(maxWrites, headroom, underCeiling));
  return {
    writes,
    explain: [
      `used: ${usedToday} written in the last 24h + ${loaderToday} by this loader today = ${used}`,
      `100000 free − ${reserve} reserved for the app − used = ${headroom}`,
      `${LOAD_CEILING} ceiling − used = ${underCeiling}`,
      `run budget (also ≤ --max-writes ${maxWrites}): ${writes}`,
    ],
  };
}

export interface RunPlan {
  /** Batches to apply this run, in order. */
  apply: ManifestBatch[];
  /** Worst-case rows written by `apply`. */
  writes: number;
  /** Batches left after this run. */
  remaining: ManifestBatch[];
  /** The state's progress for this manifest, reset if it was for another one. */
  done: string[];
  /** Why progress was reset, when it was. */
  note?: string;
}

/**
 * Which batches this run applies: the manifest's batches not yet done, in
 * order, while the worst case fits the budget. Throws if a weekly diff isn't
 * built on what this target last finished loading.
 */
export function planRun(
  manifest: ParksManifest,
  target: TargetState,
  budgetWrites: number,
): RunPlan {
  if (manifest.base) {
    const loaded = target.completed;
    if (!loaded || loaded.snapshotSha256 !== manifest.base.snapshotSha256) {
      throw new Error(
        `this is a weekly diff on build ${manifest.base.manifestId}, but this target ` +
          (loaded ? `last finished ${loaded.manifestId}` : 'has never finished a load') +
          '. Load a full manifest, or build the diff with --since that manifest.',
      );
    }
  }
  let note: string | undefined;
  let done = target.done;
  if (target.manifestId !== manifest.id) {
    if (target.manifestId && target.done.length > 0) {
      note =
        `progress on ${target.manifestId} (${target.done.length} batches) is dropped: ` +
        'upserts are idempotent, so starting this manifest from batch 1 is safe.';
    }
    done = [];
  }
  const doneSet = new Set(done);
  const todo = manifest.batches.filter((b) => !doneSet.has(b.file));
  const apply: ManifestBatch[] = [];
  let writes = 0;
  for (const batch of todo) {
    const cost = batch.rows * D1_WRITES_PER_ROW;
    if (writes + cost > budgetWrites) break;
    apply.push(batch);
    writes += cost;
  }
  const plan: RunPlan = { apply, writes, remaining: todo.slice(apply.length), done };
  if (note) plan.note = note;
  return plan;
}

/** Runs (days, for remote) a manifest needs at a given budget per run. */
export function runsNeeded(batches: readonly ManifestBatch[], budgetWrites: number): number {
  let runs = 0;
  let i = 0;
  while (i < batches.length) {
    let writes = 0;
    const start = i;
    while (i < batches.length && writes + batches[i]!.rows * D1_WRITES_PER_ROW <= budgetWrites) {
      writes += batches[i]!.rows * D1_WRITES_PER_ROW;
      i++;
    }
    if (i === start) return Infinity;
    runs++;
  }
  return runs;
}

/** The loader's state key for the production D1 (load-parks.ts). */
export const REMOTE_TARGET = 'remote:production';

/** What the weekly CI refresh (pipeline/scripts/parks-ci-prepare.ts) loads next. */
export type NextParksStep =
  /** A manifest is part loaded (last week's cap ran out): finish it before building another. */
  | { kind: 'continue'; manifestId: string }
  /** Build this week's diff on the last manifest loaded to the end. */
  | { kind: 'diff'; baseId: string }
  /** No usable base: a full manifest (unchanged parks write 0 rows, but it is budgeted at the worst case). */
  | { kind: 'full'; reason: string };

/**
 * The weekly refresh's next step for a target, from its load state and which
 * manifest folders are still on disk. A manifest that isn't finished is always
 * finished first, so a week with more changes than the cap carries on the next
 * week; a new diff is only ever built on a completed load (planRun refuses
 * anything else).
 */
export function nextParksStep(
  state: LoadState | null,
  hasManifest: (id: string) => boolean,
  targetKey: string = REMOTE_TARGET,
): NextParksStep {
  const target = state?.targets[targetKey];
  if (!target) return { kind: 'full', reason: `no load state for ${targetKey}` };
  const completedId = target.completed?.manifestId ?? null;
  const pendingId = target.manifestId !== completedId ? target.manifestId : null;
  if (pendingId && hasManifest(pendingId)) return { kind: 'continue', manifestId: pendingId };
  if (completedId && hasManifest(completedId)) return { kind: 'diff', baseId: completedId };
  return {
    kind: 'full',
    reason: completedId
      ? `the files of the last completed manifest ${completedId} are missing`
      : `${targetKey} has never finished a load`,
  };
}
