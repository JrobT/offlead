// Contract (Orchestrator): finished walks for the Walks tab (T19), the Stats
// tab (T20) and anything else that lists past walks. Drafts (`recording`)
// are never listed: they belong to the walking screen's recovery prompt.
//
// Storage (schema v2, decision 58 and walking review S10, S11): a draft's fixes are kept as
// append-only chunk rows (`walkChunks`) next to a small `walks` row, and `recording` is
// indexed. Read a draft with `readWalk`, which puts its track back together; a finished walk
// is a single row with its whole track (finishing compacts it), so `db.walks.get` and
// `finishedWalks` return full tracks.
import type { TrackPoint, Walk } from '@offlead/core';
import { db as defaultDb, RECORDING_KEY, type OffleadDB } from './schema';

type Pauses = NonNullable<Walk['pauses']>;

/** Finished walks, newest first. Drafts are left out by the `recording` index, unread. */
export async function finishedWalks(db: OffleadDB = defaultDb): Promise<Walk[]> {
  return db.transaction('r', db.walks, async () => {
    const [ids, drafts] = await Promise.all([
      db.walks.orderBy('startedAt').reverse().primaryKeys(),
      draftIds(db),
    ]);
    const skip = new Set(drafts);
    const walks = await db.walks.bulkGet(ids.filter((id) => !skip.has(id)));
    return walks.filter((walk): walk is Walk => walk !== undefined && !walk.recording);
  });
}

/** The ids of every draft (a walk still being recorded), from the index. */
export function draftIds(db: OffleadDB = defaultDb): Promise<string[]> {
  return db.walks.where('recording').equals(RECORDING_KEY).primaryKeys();
}

/** Drafts with their whole tracks, newest first. */
export async function draftWalks(db: OffleadDB = defaultDb): Promise<Walk[]> {
  const ids = await draftIds(db);
  const walks = await Promise.all(ids.map((id) => readWalk(db, id)));
  return walks
    .filter((walk): walk is Walk => walk?.recording === true)
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** Sorted by `t`, one fix per time (the earlier source wins a tie). */
function mergeByTime(parts: readonly (readonly TrackPoint[])[]): TrackPoint[] {
  const byTime = new Map<number, TrackPoint>();
  for (const part of parts) for (const fix of part) if (!byTime.has(fix.t)) byTime.set(fix.t, fix);
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

/**
 * One walk with its whole track: the row's own `track` (a finished walk, or a draft written
 * before schema v2) merged with its chunks. Works inside a caller's transaction that covers
 * both tables.
 */
export function readWalk(db: OffleadDB, walkId: string): Promise<Walk | undefined> {
  return db.transaction('r', db.walks, db.walkChunks, async () => {
    const [walk, chunks] = await Promise.all([
      db.walks.get(walkId),
      db.walkChunks.where('walkId').equals(walkId).sortBy('seq'),
    ]);
    if (!walk) return undefined;
    if (!chunks.length) return walk;
    return { ...walk, track: mergeByTime([walk.track, ...chunks.map((c) => c.fixes)]) };
  });
}

export type AppendResult = 'saved' | 'recreated' | 'finished';

/**
 * Saves a draft as the recorder sees it, writing only what changed: `fixes` (those not yet
 * stored) as one chunk, and the row only when its pauses changed. A draft that has gone
 * (deleted from under the recorder) is written again whole from `track`; one that has been
 * finished meanwhile is left alone, so a late save can never turn it back into a draft.
 */
export function appendToDraft(
  db: OffleadDB,
  draft: Walk,
  change: { fixes: readonly TrackPoint[]; track: readonly TrackPoint[]; pauses: Pauses },
): Promise<AppendResult> {
  return db.transaction('rw', db.walks, db.walkChunks, async (): Promise<AppendResult> => {
    const row = await db.walks.get(draft.id);
    if (row && !row.recording) return 'finished';
    if (!row) {
      await db.walks.put({ ...draft, recording: true, track: [], pauses: change.pauses });
      if (change.track.length)
        await db.walkChunks.add({ walkId: draft.id, fixes: [...change.track] });
      return 'recreated';
    }
    if (change.fixes.length)
      await db.walkChunks.add({ walkId: draft.id, fixes: [...change.fixes] });
    if (JSON.stringify(row.pauses ?? []) !== JSON.stringify(change.pauses)) {
      await db.walks.put({ ...row, pauses: change.pauses });
    }
    return 'saved';
  });
}

/** Adds fixes to a draft's track as one chunk (the caller has checked it is a draft). */
export async function appendFixes(
  db: OffleadDB,
  walkId: string,
  fixes: readonly TrackPoint[],
): Promise<void> {
  if (fixes.length) await db.walkChunks.add({ walkId, fixes: [...fixes] });
}

/** Removes a walk and any chunks of its track. */
export function deleteWalk(db: OffleadDB, walkId: string): Promise<void> {
  return db.transaction('rw', db.walks, db.walkChunks, async () => {
    await db.walkChunks.where('walkId').equals(walkId).delete();
    await db.walks.delete(walkId);
  });
}

/**
 * Writes a walk as one row with its whole track and drops its chunks (finishing a walk).
 * Call it inside a transaction that covers both tables, so the two never disagree.
 */
export async function putCompacted(db: OffleadDB, walk: Walk): Promise<void> {
  await db.walkChunks.where('walkId').equals(walk.id).delete();
  await db.walks.put(walk);
}

/**
 * One finished walk with its full track (what the GPX export reads), or undefined when there is
 * no such walk or it is still a draft.
 */
export async function finishedWalk(
  id: string,
  db: OffleadDB = defaultDb,
): Promise<Walk | undefined> {
  const walk = await db.walks.get(id);
  return walk && !walk.recording ? walk : undefined;
}
