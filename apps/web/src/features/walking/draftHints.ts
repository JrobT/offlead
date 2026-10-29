// Tombstones (`offlead.walking.deleted`, review S5): ids of walks deleted on
// purpose. A native journal whose Dexie walk is missing is deleted only when
// its walk has a tombstone (or the journal holds a few fixes at most);
// otherwise IndexedDB lost the walk, and the journal is rebuilt into a draft.
// A hint only: when storage is blocked or cleared, the journal is rebuilt and
// the recovery prompt asks again.
//
// (The draft-id hint that review S11 added here is gone: drafts are found by
// the `recording` index since schema v2.)

export const DELETED_KEY = 'offlead.walking.deleted';
/** Tombstones kept; an older one has long since met its journal. */
const MAX_TOMBSTONES = 50;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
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
}

export function wasDeleted(walkId: string): boolean {
  return tombstones().includes(walkId);
}

/** The walk's journal is gone too: the tombstone has done its job. */
export function forgetDeleted(walkId: string): void {
  const ids = tombstones();
  if (ids.includes(walkId)) writeTombstones(ids.filter((id) => id !== walkId));
}
