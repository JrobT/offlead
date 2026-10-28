// Recovery after a reload, a kill or a crash (plan T12, T14 design notes):
//
// - Every native journal is folded into its walk's Dexie draft (deduplicated
//   by `t`), and the journal is cleared only after that Dexie write has
//   committed.
// - A journal with no Dexie walk is an orphan, because Start writes the draft
//   before the watcher starts: the walk was deleted, not lost. It is deleted.
// - A journal for a walk that has already been finished is leftover from a
//   crash between the finish commit and the clear; it is cleared.
import type { Walk } from '@offlead/core';
import type { OffleadDB } from '../../lib/db/schema';
import type { WalkJournal } from '../../lib/platform/types';
import { mergeFixes } from './draft';

export interface RecoveryResult {
  /** Fixes folded into drafts from journals. */
  recovered: number;
  /** Journals deleted because their walk is gone or already finished. */
  cleared: number;
}

export async function recoverJournals(
  db: OffleadDB,
  journal: WalkJournal,
  /** Walk ids a live recorder owns; their journals are left alone. */
  skip: ReadonlySet<string> = new Set(),
): Promise<RecoveryResult> {
  const result: RecoveryResult = { recovered: 0, cleared: 0 };
  let ids: string[];
  try {
    ids = await journal.list();
  } catch {
    return result;
  }
  for (const id of ids) {
    if (skip.has(id)) continue;
    try {
      const walk = await db.walks.get(id);
      if (walk?.recording) {
        const points = await journal.read(id);
        const merged = mergeFixes(walk.track, points, walk.pauses ?? []);
        // The Dexie write commits before the journal is cleared.
        if (merged.added) await db.walks.put({ ...walk, track: merged.track });
        result.recovered += merged.added;
        // Keep a draft's journal: on Android the recording may still be running
        // (app swiped away), and clearing an unwatched journal stops it. The
        // recorder clears it once the walk is finished; folding again is safe
        // because mergeFixes dedupes by time.
        continue;
      }
      await journal.clear(id);
      result.cleared += 1;
    } catch (error) {
      // Leave the journal for the next launch: it is the only copy of those fixes.
      console.warn('[recovery] could not recover a journal', error);
    }
  }
  return result;
}

/** Walks still being recorded (drafts), newest first. */
export async function findDrafts(db: OffleadDB): Promise<Walk[]> {
  return db.walks
    .orderBy('startedAt')
    .reverse()
    .filter((walk) => walk.recording === true)
    .toArray();
}
