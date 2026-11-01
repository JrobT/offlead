/**
 * Summary nudge rules (SPEC §J5 item 5, SPEC decision 75).
 *
 * Pure functions: no React, no DOM, never throws. The nudge fires after
 * walks 3, 10 and 25 (the walk that has just been finished), at most one
 * per 14 days, never again after two dismissals.
 */

export const NUDGE_STORAGE_KEY = 'offlead.unlock.nudge.v1';

/** Minimum gap between nudges, in ms (14 days). */
export const NUDGE_GAP_MS = 14 * 24 * 3600 * 1000;

/** The walk counts that trigger a nudge (the walk that has just finished). */
export const NUDGE_WALKS = [3, 10, 25] as const;

export type NudgeWalk = (typeof NUDGE_WALKS)[number];

export interface NudgeState {
  /** The walk count of the last shown nudge (0 = never shown). */
  lastShownAt: number;
  /** How many times the user has dismissed (nudge stops after this reaches 2). */
  dismissals: number;
}

const initialNudgeState: NudgeState = { lastShownAt: 0, dismissals: 0 };

/** A minimal storage interface for the nudge state. */
export interface NudgeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Whether the nudge should show right now.
 *
 * True only when:
 * - the user is not yet unlocked,
 * - `finishedWalks` is one of 3, 10 or 25 (the walk that just finished),
 * - at least 14 days have passed since `state.lastShownAt` (or never shown),
 * - `state.dismissals` is less than 2.
 */
export function shouldShowNudge(
  finishedWalks: number,
  unlocked: boolean,
  now: number,
  state: NudgeState,
): boolean {
  if (unlocked) return false;
  if (state.dismissals >= 2) return false;
  if (!NUDGE_WALKS.includes(finishedWalks as NudgeWalk)) return false;

  if (state.lastShownAt === 0) return true;
  return now - state.lastShownAt >= NUDGE_GAP_MS;
}

/**
 * Returns the next nudge state after showing one (records the dismissal of
 * this nudge's window by setting lastShownAt to now).
 */
export function nextStateOnShow(state: NudgeState, now: number): NudgeState {
  return { ...state, lastShownAt: now };
}

/**
 * Returns the next nudge state after dismissing (increments dismissals,
 * does not set lastShownAt so the 14-day window still applies).
 */
export function nextStateOnDismiss(state: NudgeState): NudgeState {
  return { ...state, dismissals: state.dismissals + 1 };
}

/**
 * Reads the nudge state from storage. Returns the initial state when the
 * key is missing or the value is invalid (defensive JSON parsing).
 */
export function readNudgeState(storage: NudgeStorage): NudgeState {
  try {
    const raw = storage.getItem(NUDGE_STORAGE_KEY);
    if (!raw) return initialNudgeState;
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return initialNudgeState;
    const lastShownAt = typeof parsed.lastShownAt === 'number' ? parsed.lastShownAt : 0;
    const dismissals =
      typeof parsed.dismissals === 'number' ? Math.max(0, Math.min(parsed.dismissals, 10)) : 0;
    return { lastShownAt, dismissals };
  } catch {
    return initialNudgeState;
  }
}

/**
 * Writes the nudge state to storage. Never throws.
 */
export function writeNudgeState(storage: NudgeStorage, state: NudgeState): void {
  try {
    storage.setItem(NUDGE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode or blocked storage: silently ignore.
  }
}
