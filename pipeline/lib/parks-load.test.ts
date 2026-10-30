import { describe, expect, it } from 'vitest';
import type { ManifestBatch, ParksManifest } from './parks-d1';
import {
  DEFAULT_MAX_WRITES,
  DEFAULT_RESERVE,
  LOAD_CEILING,
  PRODUCTION_FLAG,
  REMOTE_TARGET,
  emptyTarget,
  nextParksStep,
  parseD1Info,
  parseLoadArgs,
  planRun,
  runBudget,
  runsNeeded,
  utcDay,
} from './parks-load';

const M = ['--manifest', 'm.json'];

const batch = (n: number, rows = 500): ManifestBatch => ({
  file: `batch-${String(n).padStart(4, '0')}.sql`,
  kind: 'upsert',
  rows,
  firstId: 'osm:w1',
  lastId: 'osm:w2',
  sha256: 'x',
});

const manifest = (batches: ManifestBatch[], over: Partial<ParksManifest> = {}): ParksManifest => ({
  version: 1,
  id: 'm1',
  key: 'gb',
  createdAt: '2026-10-28T00:00:00Z',
  filter: 'reportable',
  bbox: null,
  source: {},
  snapshot: { file: 'rows.ndjson', rows: 100, sha256: 'snap1' },
  base: null,
  totals: {
    features: 0,
    parks: 0,
    added: 0,
    changed: 0,
    unchanged: 0,
    deletes: 0,
    batches: batches.length,
    maxRowsWritten: 0,
  },
  batches,
  ...over,
});

describe('parseLoadArgs', () => {
  it('defaults to local, the 10k cap and the 90k reserve', () => {
    expect(parseLoadArgs(['--', ...M])).toEqual({
      manifest: 'm.json',
      target: 'local',
      dryRun: false,
      maxWrites: DEFAULT_MAX_WRITES,
      reserve: DEFAULT_RESERVE,
    });
  });

  it('refuses --remote without the production flag, even for a dry run', () => {
    expect(() => parseLoadArgs([...M, '--remote'])).toThrow(/PRODUCTION/);
    expect(() => parseLoadArgs([...M, '--remote', '--dry-run'])).toThrow(/PRODUCTION/);
    expect(parseLoadArgs([...M, '--remote', PRODUCTION_FLAG]).target).toBe('remote');
  });

  it('refuses mixed, unknown and out-of-range arguments', () => {
    expect(() => parseLoadArgs([...M, '--local', '--remote', PRODUCTION_FLAG])).toThrow();
    expect(() => parseLoadArgs([...M, PRODUCTION_FLAG])).toThrow(/only goes with --remote/);
    expect(() => parseLoadArgs([...M, '--force'])).toThrow(/unknown/);
    expect(() => parseLoadArgs([...M, '--reserve', '5000'])).toThrow(/--reserve/);
    expect(() => parseLoadArgs([...M, '--max-writes', '1.5'])).toThrow(/--max-writes/);
    expect(() => parseLoadArgs([...M, '--max-writes', '60001'])).toThrow(/--max-writes/);
    expect(() => parseLoadArgs([...M, '--max-writes'])).toThrow(/needs a value/);
    expect(() => parseLoadArgs(['--local'])).toThrow(/--manifest/);
    expect(() => parseLoadArgs([...M, '--remote', PRODUCTION_FLAG, '--persist-to', 'x'])).toThrow();
    expect(() => parseLoadArgs([...M, '--writes-used-today', '5'])).toThrow();
  });

  it('reads the optional values', () => {
    const o = parseLoadArgs([
      ...M,
      '--remote',
      PRODUCTION_FLAG,
      '--dry-run',
      '--max-writes',
      '12000',
      '--reserve',
      '50000',
      '--writes-used-today',
      '321',
    ]);
    expect(o).toMatchObject({
      dryRun: true,
      maxWrites: 12000,
      reserve: 50000,
      writesUsedToday: 321,
    });
  });
});

describe('parseD1Info', () => {
  it('reads rows_written_24h from wrangler d1 info --json, after any log lines', () => {
    const out = `⛅️ wrangler 4\n{"name":"offlead","rows_written_24h":4312,"rows_read_24h":9}`;
    expect(parseD1Info(out)).toBe(4312);
  });

  it('fails closed when the metric is missing', () => {
    expect(() => parseD1Info('{"name":"offlead"}')).toThrow(/rows_written_24h/);
    expect(() => parseD1Info('error')).toThrow();
  });
});

describe('runBudget', () => {
  it('keeps the reserve and the day’s writes free on remote', () => {
    const b = runBudget({
      target: 'remote',
      maxWrites: 40_000,
      reserve: DEFAULT_RESERVE,
      usedToday: 1_200,
      loaderToday: 0,
    });
    expect(b.writes).toBe(100_000 - 90_000 - 1_200);
    expect(
      runBudget({
        target: 'remote',
        maxWrites: 40_000,
        reserve: 50_000,
        usedToday: 0,
        loaderToday: 0,
      }).writes,
    ).toBe(40_000);
  });

  it('counts the loader’s own writes today, and never goes negative', () => {
    expect(
      runBudget({
        target: 'remote',
        maxWrites: 40_000,
        reserve: 50_000,
        usedToday: 30_000,
        loaderToday: 15_000,
      }).writes,
    ).toBe(5_000);
    expect(
      runBudget({
        target: 'remote',
        maxWrites: 40_000,
        reserve: 90_000,
        usedToday: 20_000,
        loaderToday: 0,
      }).writes,
    ).toBe(0);
  });

  it('never takes the day past the 60k ceiling, whatever the reserve', () => {
    const at = (usedToday: number) =>
      runBudget({ target: 'remote', maxWrites: 60_000, reserve: 20_000, usedToday, loaderToday: 0 })
        .writes;
    expect(at(0)).toBe(LOAD_CEILING);
    expect(at(55_000)).toBe(5_000);
    expect(at(61_000)).toBe(0);
  });

  it('applies only --max-writes locally, and needs the day’s writes remotely', () => {
    expect(
      runBudget({
        target: 'local',
        maxWrites: 7,
        reserve: 90_000,
        usedToday: null,
        loaderToday: 99,
      }).writes,
    ).toBe(7);
    expect(() =>
      runBudget({
        target: 'remote',
        maxWrites: 7,
        reserve: 90_000,
        usedToday: null,
        loaderToday: 0,
      }),
    ).toThrow();
  });
});

describe('planRun', () => {
  const batches = [batch(1), batch(2), batch(3), batch(4, 100)];

  it('applies whole batches while the worst case fits, in order', () => {
    const plan = planRun(manifest(batches), emptyTarget(), 2_100);
    expect(plan.apply.map((b) => b.file)).toEqual(['batch-0001.sql', 'batch-0002.sql']);
    expect(plan.writes).toBe(2_000);
    expect(plan.remaining).toHaveLength(2);
  });

  it('resumes after the batches already done', () => {
    const target = {
      ...emptyTarget(),
      manifestId: 'm1',
      done: ['batch-0001.sql', 'batch-0002.sql'],
    };
    const plan = planRun(manifest(batches), target, 10_000);
    expect(plan.apply.map((b) => b.file)).toEqual(['batch-0003.sql', 'batch-0004.sql']);
    expect(plan.remaining).toHaveLength(0);
  });

  it('starts over (safely) when the manifest changed', () => {
    const target = { ...emptyTarget(), manifestId: 'old', done: ['batch-0001.sql'] };
    const plan = planRun(manifest(batches), target, 1_500);
    expect(plan.apply.map((b) => b.file)).toEqual(['batch-0001.sql']);
    expect(plan.note).toMatch(/idempotent/);
  });

  it('applies nothing when the budget is under one batch', () => {
    expect(planRun(manifest(batches), emptyTarget(), 999).apply).toHaveLength(0);
  });

  it('refuses a weekly diff that is not built on what this target last loaded', () => {
    const diff = manifest(batches, {
      id: 'm2',
      base: { manifestId: 'm1', snapshotSha256: 'snap1', rows: 100 },
    });
    expect(() => planRun(diff, emptyTarget(), 10_000)).toThrow(/never finished/);
    const other = {
      ...emptyTarget(),
      completed: { manifestId: 'm0', snapshotSha256: 'snap0', rows: 1, at: '' },
    };
    expect(() => planRun(diff, other, 10_000)).toThrow(/last finished m0/);
    const right = {
      ...emptyTarget(),
      completed: { manifestId: 'm1', snapshotSha256: 'snap1', rows: 100, at: '' },
    };
    expect(planRun(diff, right, 10_000).apply).toHaveLength(4);
  });
});

describe('runsNeeded', () => {
  it('counts the days a manifest takes at a budget', () => {
    const many = Array.from({ length: 52 }, (_, i) => batch(i + 1));
    expect(runsNeeded(many, 10_000)).toBe(6); // 10 batches (10k) a day
    expect(runsNeeded(many, 40_000)).toBe(2); // 40 batches (40k) a day
    expect(runsNeeded(many, 999)).toBe(Infinity);
    expect(runsNeeded([], 1)).toBe(0);
  });
});

describe('nextParksStep (weekly CI refresh)', () => {
  const completed = (id: string) => ({
    manifestId: id,
    snapshotSha256: `snap-${id}`,
    rows: 10,
    at: '2026-10-29T00:00:00Z',
  });
  const stateWith = (target: Partial<ReturnType<typeof emptyTarget>>) => ({
    version: 1 as const,
    targets: { [REMOTE_TARGET]: { ...emptyTarget(), ...target } },
  });
  const all = () => true;

  it('loads a full manifest when there is no state', () => {
    expect(nextParksStep(null, all)).toMatchObject({ kind: 'full' });
    expect(nextParksStep({ version: 1, targets: {} }, all)).toMatchObject({ kind: 'full' });
    expect(nextParksStep(stateWith({ manifestId: null }), all)).toMatchObject({ kind: 'full' });
  });

  it('builds a diff on the last completed load', () => {
    const s = stateWith({ manifestId: 'a', completed: completed('a') });
    expect(nextParksStep(s, all)).toEqual({ kind: 'diff', baseId: 'a' });
  });

  it('finishes a part-loaded manifest before building another (a week over the cap)', () => {
    const s = stateWith({ manifestId: 'b', done: ['batch-0001.sql'], completed: completed('a') });
    expect(nextParksStep(s, all)).toEqual({ kind: 'continue', manifestId: 'b' });
    const first = stateWith({ manifestId: 'a', done: ['batch-0001.sql'] });
    expect(nextParksStep(first, all)).toEqual({ kind: 'continue', manifestId: 'a' });
  });

  it('falls back when manifest files are missing', () => {
    const s = stateWith({ manifestId: 'b', completed: completed('a') });
    expect(nextParksStep(s, (id) => id === 'a')).toEqual({ kind: 'diff', baseId: 'a' });
    expect(nextParksStep(s, () => false)).toMatchObject({ kind: 'full' });
    const first = stateWith({ manifestId: 'a' });
    expect(nextParksStep(first, () => false)).toMatchObject({ kind: 'full' });
  });

  it('only reads its own target', () => {
    const s = {
      version: 1 as const,
      targets: { 'local:/x': { ...emptyTarget(), manifestId: 'a', completed: completed('a') } },
    };
    expect(nextParksStep(s, all)).toMatchObject({ kind: 'full' });
  });
});

it('utcDay is the UTC date', () => {
  expect(utcDay(new Date('2026-10-28T23:30:00-02:00'))).toBe('2026-10-29');
});
