// Two small hints in localStorage that save work on launch and protect a
// journal that has outlived its walk. Both are hints only: when storage is
// blocked or cleared, the code falls back to the full answer.
//
// - The draft hint (`offlead.walking.draft`, review S11): the id of the walk
//   being recorded, or `none` once a scan of every walk found no draft. Absent
//   means unknown, so `findDrafts` scans once and writes the answer. Only a
//   scan writes `none`; starting a walk writes its id; finishing or deleting
//   it removes the hint.
// - Tombstones (`offlead.walking.deleted`, review S5): ids of walks deleted on
//   purpose. A native journal whose Dexie walk is missing is deleted only when
//   its walk has a tombstone (or the journal holds a few fixes at most);
//   otherwise IndexedDB lost the walk, and the journal is rebuilt into a draft.

export const DRAFT_HINT_KEY = 'offlead.walking.draft';
export const DELETED_KEY = 'offlead.walking.deleted';
const NONE = 'none';
/** Tombstones kept; an older one has long since met its journal. */
const MAX_TOMBSTONES = 50;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The draft's id, null if a scan found none, or undefined when unknown. */
export function readDraftHint(): string | null | undefined {
  try {
    const value = storage()?.getItem(DRAFT_HINT_KEY);
    if (value === null || value === undefined || value === '') return undefined;
    return value === NONE ? null : value;
  } catch {
    return undefined;
  }
}

/** Records the draft's id, or (from a full scan only) that there is none. */
export function setDraftHint(walkId: string | null): void {
  const store = storage();
  try {
    store?.setItem(DRAFT_HINT_KEY, walkId ?? NONE);
  } catch {
    // Full storage: an old `none` must not hide this draft, so fall back to unknown.
    try {
      store?.removeItem(DRAFT_HINT_KEY);
    } catch {
      // Nothing more to do: the read fails too, and finds the draft by scanning.
    }
  }
}

/** The walk is no longer a draft (finished or deleted): forget the hint if it names it. */
export function clearDraftHint(walkId: string): void {
  try {
    const store = storage();
    if (store?.getItem(DRAFT_HINT_KEY) === walkId) store.removeItem(DRAFT_HINT_KEY);
  } catch {
    // Blocked storage: there is no hint to forget.
  }
}

function tombstones(): string[] {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(DELETED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeTombstones(ids: string[]): void {
  try {
    if (ids.length) storage()?.setItem(DELETED_KEY, JSON.stringify(ids.slice(-MAX_TOMBSTONES)));
    else storage()?.removeItem(DELETED_KEY);
  } catch {
    // Without a tombstone the journal is rebuilt into a draft, and the prompt asks again.
  }
}

/** Call before deleting a walk on purpose, so its journal is deleted rather than rebuilt. */
export function markWalkDeleted(walkId: string): void {
  writeTombstones([...tombstones().filter((id) => id !== walkId), walkId]);
  clearDraftHint(walkId);
}

export function wasDeleted(walkId: string): boolean {
  return tombstones().includes(walkId);
}

/** The walk's journal is gone too: the tombstone has done its job. */
export function forgetDeleted(walkId: string): void {
  const ids = tombstones();
  if (ids.includes(walkId)) writeTombstones(ids.filter((id) => id !== walkId));
}
