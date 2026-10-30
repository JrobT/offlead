// The first-run intro (SPEC J1 step 1, T34): whether it has been seen, and what it chose.
//
// "Seen" is a localStorage flag rather than a settings column: Walk has to decide before its
// first paint, and IndexedDB answers too late for that (the theme mirror in lib/settings.ts has
// the same reason). The key starts with `offlead.`, so "Delete all data" clears it and the app
// is as it was on day one.

export const INTRO_PATH = '/welcome';
export const INTRO_SEEN_KEY = 'offlead.introSeen';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * True once the intro has been finished or skipped. Where storage is blocked the flag could
 * never stick, so the intro would show on every launch: it counts as seen instead.
 */
export function introSeen(store: Storage | null = storage()): boolean {
  if (!store) return true;
  try {
    return store.getItem(INTRO_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

export function markIntroSeen(store: Storage | null = storage()): void {
  try {
    store?.setItem(INTRO_SEEN_KEY, '1');
  } catch {
    // Blocked storage: introSeen already answers true there.
  }
}

/**
 * Called once before the first render (main.tsx): a first visit to Walk opens on the intro
 * straight away, so the tab bar never flashes up first. WalkScreen's redirect covers every
 * later arrival at `/`.
 */
export function openIntroOnFirstVisit(
  location: Pick<Location, 'pathname'> = window.location,
  history: Pick<History, 'replaceState' | 'state'> = window.history,
): void {
  if (location.pathname !== '/' || introSeen()) return;
  history.replaceState(history.state, '', INTRO_PATH);
}

/**
 * "Type a postcode instead" in the intro: for the rest of this session a chip opens the postcode
 * field at once, instead of asking about location a second time. Not stored: on a later launch
 * Walk asks as it always has.
 */
let postcodeChosen = false;

export function choosePostcodeStart(): void {
  postcodeChosen = true;
}

export function postcodeStartChosen(): boolean {
  return postcodeChosen;
}

/** Test helper. */
export function resetIntroChoiceForTests(): void {
  postcodeChosen = false;
}
