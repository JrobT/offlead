// Recovery after a reload, a kill or a crash (plan T12, T14 design notes):
//
// - Every native journal is folded into its walk's Dexie draft (deduplicated
//   by `t`). The journal is read first (a native call can't sit inside a
//   Dexie transaction), then the walk is read, merged and written in one
//   transaction, so a recorder save racing it can't be overwritten with old
//   pauses (review S4). A draft's journal is kept: on Android the recording
//   may still be running, and clearing an unwatched journal stops it.
// - A journal whose walk is gone was deleted on purpose only if the walk has a
//   tombstone (or the journal holds a few fixes at most). Otherwise IndexedDB
//   lost the walk (storage evicted, or a draft write lost in a power cut, while
//   the fsynced journal survived): the journal is rebuilt into a draft and the
//   prompt decides (review S5).
// - A journal for a walk that has already been finished is leftover from a
//   crash between the finish commit and the clear; it is cleared.
import type { Walk } from '@offlead/core';
import type { OffleadDB } from '../../lib/db/schema';
import type { WalkJournal } from '../../lib/platform/types';
import { mergeFixes, newDraft } from './draft';
import { forgetDeleted, readDraftHint, setDraftHint, wasDeleted } from './draftHints';

export interface RecoveryResult {
  /** Fixes folded into drafts from journals (or rebuilt into one). */
  recovered: number;
  /** Journals deleted because their walk is gone or already finished. */
  cleared: number;
}

/** An orphan journal with more fixes than this holds a walk worth asking about. */
export const ORPHAN_MAX_FIXES = 5;

type Outcome = { kind: 'kept' | 'rebuilt'; added: number } | { kind: 'clear' };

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
      const points = await journal.read(id);
      const outcome = await db.transaction('rw', db.walks, async (): Promise<Outcome> => {
        const walk = await db.walks.get(id);
        if (walk?.recording) {
          const merged = mergeFixes(walk.track, points, walk.pauses ?? []);
          if (merged.added) await db.walks.put({ ...walk, track: merged.track });
          return { kind: 'kept', added: merged.added };
        }
        if (walk) return { kind: 'clear' };
        const track = mergeFixes([], points).track;
        if (wasDeleted(id) || track.length <= ORPHAN_MAX_FIXES) return { kind: 'clear' };
        await db.walks.put({ ...newDraft(track[0]!.t, null), id, track });
        return { kind: 'rebuilt', added: track.length };
      });
      if (outcome.kind !== 'clear') {
        // A rebuilt draft must not hide behind an earlier scan's `none`.
        if (outcome.kind === 'rebuilt') setDraftHint(id);
        result.recovered += outcome.added;
        continue;
      }
      await journal.clear(id);
      forgetDeleted(id);
      result.cleared += 1;
    } catch (error) {
      // Leave the journal for the next launch: it is the only copy of those fixes.
      console.warn('[recovery] could not recover a journal', error);
    }
  }
  return result;
}

/**
 * Walks still being recorded (drafts), newest first. The draft hint (review
 * S11) avoids loading every walk with its whole track on each launch: the
 * hinted draft is read by id, `none` means a scan already found none, and only
 * an unknown or stale hint scans the table (and records what it found).
 */
export async function findDrafts(db: OffleadDB): Promise<Walk[]> {
  const hint = readDraftHint();
  if (hint === null) return [];
  if (hint !== undefined) {
    const walk = await db.walks.get(hint);
    if (walk?.recording) return [walk];
  }
  const drafts = await db.walks
    .orderBy('startedAt')
    .reverse()
    .filter((walk) => walk.recording === true)
    .toArray();
  setDraftHint(drafts[0]?.id ?? null);
  return drafts;
}
