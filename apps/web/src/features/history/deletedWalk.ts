// A walk that was just deleted, so the list it returns to can show its row collapsing away
// (DESIGN.md §5, M7). Cosmetic only: the walk is already gone from the database by the time this
// is set, so an interrupted animation, a reload or a missing hint never leaves data behind.
import type { WalkRowData } from './groupByMonth';

/** How long after a delete the hint still counts (the screen change after it takes ~300 ms). */
const FRESH_MS = 5000;

let recent: { walk: WalkRowData; at: number } | null = null;

/** The row data a list needs to draw the walk once more, which is all that is kept. */
export function rowOf(walk: WalkRowData): WalkRowData {
  const { id, startedAt, loopId, distanceM, durationSec } = walk;
  return { id, startedAt, loopId, distanceM, durationSec };
}

/** Called once the walk has been removed from the database. */
export function rememberDeletedWalk(walk: WalkRowData, now: number = Date.now()): void {
  recent = { walk: rowOf(walk), at: now };
}

/** The walk deleted a moment ago, if any. Reading does not clear it: forget it once shown. */
export function recentDeletedWalk(now: number = Date.now()): WalkRowData | null {
  return recent && now - recent.at <= FRESH_MS ? recent.walk : null;
}

export function forgetDeletedWalk(): void {
  recent = null;
}
