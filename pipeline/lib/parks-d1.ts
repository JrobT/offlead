// The parks table for the production D1, as sorted SQL batch files with a
// manifest (pipeline/parks-batches.ts writes them, pipeline/scripts/load-parks.ts
// applies them). Pure: no file or network access here.
//
// Why batches and a filter (docs/evidence/PARKS/README.md): D1's free plan
// allows 100k rows written a day, the app itself may write up to 90k at its
// caps, and every new park costs 2 rows written (the row and its primary-key
// index, since migration 0007 dropped `parks_position`). So only parks a report
// can be about are loaded, a few thousand rows at a time, and a weekly rebuild
// loads only what changed.
import { createHash } from 'node:crypto';
import { ALIAS_KINDS } from './tags';
import { sqlString, type ParkRow } from './parks-sql';

/**
 * Which green features become `parks` rows.
 *
 * - `reportable` (default): what the app can actually report on. A walk's
 *   park ids come from the basemap's named park labels (`parkIdFromFeatureId`
 *   in packages/core/src/areaContext.ts), so only **named OSM** park-like
 *   areas can ever be sent to POST /reports. `os:` ids, grass, woods and
 *   unnamed areas never are.
 * - `all`: every green feature with a park id (GB: 1.4M rows, months of D1
 *   writes). Kept for tests and for a future reader of the table.
 */
export type ParkFilter = 'reportable' | 'all';

export const PARK_FILTERS: readonly ParkFilter[] = ['reportable', 'all'];

/** The park-like kinds a report can be about (the OS alias kinds plus public gardens: never grass, wood or forest). */
export const REPORTABLE_KINDS: ReadonlySet<string> = new Set([...ALIAS_KINDS, 'garden']);

/** Whether a green feature's properties pass the filter (the geometry is checked later). */
export function keepPark(props: Record<string, unknown> | null, filter: ParkFilter): boolean {
  if (filter === 'all') return true;
  const p = props ?? {};
  return (
    typeof p['park_id'] === 'string' &&
    p['park_id'].startsWith('osm:') &&
    typeof p['kind'] === 'string' &&
    REPORTABLE_KINDS.has(p['kind']) &&
    typeof p['name'] === 'string' &&
    p['name'].trim() !== ''
  );
}

/**
 * D1 rows written per row of a batch, measured against the local D1 in
 * apps/worker/test/parks-load.test.ts: since migration 0007 dropped the
 * `parks_position` index, a new park writes 2 (the row and its primary-key
 * index), a changed one 1, an unchanged one 0, a delete 1. The loader charges
 * every row the worst case, 2, before it runs.
 */
export const D1_WRITES_PER_ROW = 2;

/** Rows per INSERT statement: about 10 KB of SQL, far under D1's 100 KB statement limit. */
export const ROWS_PER_STATEMENT = 100;

/** Rows per batch file (5 statements). One batch is the loader's unit of progress. */
export const DEFAULT_BATCH_ROWS = 500;

const byId = (a: { parkId: string }, b: { parkId: string }) =>
  a.parkId < b.parkId ? -1 : a.parkId > b.parkId ? 1 : 0;

/** Sorted by park id (code-unit order, the same on every machine). */
export function sortParks(rows: readonly ParkRow[]): ParkRow[] {
  return [...rows].sort(byId);
}

const valuesOf = (r: ParkRow) =>
  `(${sqlString(r.parkId)}, ${r.lat}, ${r.lng}, ${r.name === null ? 'NULL' : sqlString(r.name)})`;

/**
 * One upsert for up to ROWS_PER_STATEMENT parks. Idempotent and cheap to
 * repeat: a park whose position and name are unchanged is not touched (0 rows
 * written), unlike `INSERT OR REPLACE`, which deletes and re-inserts every row
 * it meets (review M2). A new park writes 2 rows, a changed one 1.
 */
export function upsertSql(rows: readonly ParkRow[]): string {
  if (rows.length === 0 || rows.length > ROWS_PER_STATEMENT) {
    throw new Error(`upsertSql takes 1 to ${ROWS_PER_STATEMENT} rows, got ${rows.length}`);
  }
  return (
    `INSERT INTO parks (park_id, lat, lng, name) VALUES ${rows.map(valuesOf).join(', ')} ` +
    `ON CONFLICT(park_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, name = excluded.name ` +
    `WHERE parks.lat IS NOT excluded.lat OR parks.lng IS NOT excluded.lng OR parks.name IS NOT excluded.name;`
  );
}

/** One DELETE for up to ROWS_PER_STATEMENT park ids. Deleting a missing id writes nothing. */
export function deleteSql(ids: readonly string[]): string {
  if (ids.length === 0 || ids.length > ROWS_PER_STATEMENT) {
    throw new Error(`deleteSql takes 1 to ${ROWS_PER_STATEMENT} ids, got ${ids.length}`);
  }
  return `DELETE FROM parks WHERE park_id IN (${ids.map(sqlString).join(', ')});`;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** A batch file's SQL: one statement per line (D1's exec and wrangler both take that). */
export function batchSql(batch: BatchContent): string {
  const lines =
    batch.kind === 'upsert'
      ? chunks(batch.rows, ROWS_PER_STATEMENT).map(upsertSql)
      : chunks(batch.ids, ROWS_PER_STATEMENT).map(deleteSql);
  return lines.join('\n') + '\n';
}

export type BatchContent = { kind: 'upsert'; rows: ParkRow[] } | { kind: 'delete'; ids: string[] };

/** The snapshot line of a park (`rows.ndjson`): `[id, lat, lng, name]`. */
export const rowLine = (r: ParkRow) => JSON.stringify([r.parkId, r.lat, r.lng, r.name]);

export function parseRowLine(line: string): ParkRow | null {
  if (!line.trim()) return null;
  const v = JSON.parse(line) as unknown;
  if (
    !Array.isArray(v) ||
    v.length !== 4 ||
    typeof v[0] !== 'string' ||
    typeof v[1] !== 'number' ||
    typeof v[2] !== 'number' ||
    (v[3] !== null && typeof v[3] !== 'string')
  ) {
    throw new Error(`bad snapshot line: ${line.slice(0, 40)}…`);
  }
  return { parkId: v[0], lat: v[1], lng: v[2], name: v[3] as string | null };
}

export interface ParkDiff {
  /** New parks, then changed ones, sorted by id together. */
  upserts: ParkRow[];
  /** Ids in the base that the new build no longer has. */
  deletes: string[];
  added: number;
  changed: number;
  unchanged: number;
}

const same = (a: ParkRow, b: ParkRow) => a.lat === b.lat && a.lng === b.lng && a.name === b.name;

/** What turns `base` (the rows already loaded) into `next`. Both may be in any order. */
export function diffParks(base: readonly ParkRow[], next: readonly ParkRow[]): ParkDiff {
  const old = new Map(base.map((r) => [r.parkId, r]));
  const upserts: ParkRow[] = [];
  let added = 0;
  let changed = 0;
  let unchanged = 0;
  for (const row of next) {
    const prev = old.get(row.parkId);
    old.delete(row.parkId);
    if (!prev) {
      added++;
      upserts.push(row);
    } else if (!same(prev, row)) {
      changed++;
      upserts.push(row);
    } else {
      unchanged++;
    }
  }
  const deletes = [...old.keys()].sort();
  return { upserts: sortParks(upserts), deletes, added, changed, unchanged };
}

/** Upserts first (new parks become reportable sooner), then deletes. */
export function planBatches(
  upserts: readonly ParkRow[],
  deletes: readonly string[],
  batchRows = DEFAULT_BATCH_ROWS,
): BatchContent[] {
  if (!Number.isInteger(batchRows) || batchRows < 1) throw new Error('batchRows must be ≥ 1');
  return [
    ...chunks(sortParks(upserts), batchRows).map((rows): BatchContent => ({
      kind: 'upsert',
      rows,
    })),
    ...chunks([...deletes].sort(), batchRows).map((ids): BatchContent => ({ kind: 'delete', ids })),
  ];
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export interface ManifestBatch {
  /** File name, next to the manifest. */
  file: string;
  kind: 'upsert' | 'delete';
  rows: number;
  firstId: string;
  lastId: string;
  sha256: string;
}

export interface ParksManifest {
  version: 1;
  /** sha256 of the snapshot, the base and the batches: the same input gives the same id. */
  id: string;
  /** The build this came from: `gb`, `gb-greater-london`, or `custom`. */
  key: string;
  createdAt: string;
  filter: ParkFilter;
  bbox: readonly number[] | null;
  /** From the pipeline's counts.json, when it matches the build. */
  source: { osmTimestamp?: string; osGreenspaceVersion?: string };
  /** The snapshot of every park in this build (`rows.ndjson`, sorted by id). */
  snapshot: { file: string; rows: number; sha256: string };
  /** Set for a weekly diff: the snapshot that must already be loaded. Null for a full load. */
  base: { manifestId: string; snapshotSha256: string; rows: number } | null;
  totals: {
    features: number;
    parks: number;
    added: number;
    changed: number;
    unchanged: number;
    deletes: number;
    batches: number;
    /** Worst case: every batch row × D1_WRITES_PER_ROW. */
    maxRowsWritten: number;
  };
  batches: ManifestBatch[];
}

export function batchName(index: number): string {
  return `batch-${String(index + 1).padStart(4, '0')}.sql`;
}

/** The manifest's batch list and the SQL of each batch, in order. */
export function describeBatches(
  batches: readonly BatchContent[],
): { entry: ManifestBatch; sql: string }[] {
  return batches.map((b, i) => {
    const sql = batchSql(b);
    const ids = b.kind === 'upsert' ? b.rows.map((r) => r.parkId) : b.ids;
    return {
      entry: {
        file: batchName(i),
        kind: b.kind,
        rows: ids.length,
        firstId: ids[0]!,
        lastId: ids[ids.length - 1]!,
        sha256: sha256(sql),
      },
      sql,
    };
  });
}

export function manifestId(
  snapshotSha256: string,
  base: ParksManifest['base'],
  batches: readonly ManifestBatch[],
): string {
  return sha256(
    JSON.stringify({ snapshotSha256, base: base?.snapshotSha256 ?? null, batches }),
  ).slice(0, 16);
}

/** How many deletes a weekly diff may carry before the emitter refuses (a filter or source bug). */
export const MAX_DELETE_SHARE = 0.05;
