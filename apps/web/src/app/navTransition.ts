import { INTRO_PATH } from '../features/walk/intro';
import { WALKING_PATH } from '../features/walking/paths';

/**
 * Screen transitions (DESIGN.md §5, "Screens", M1). Which way a route change moves:
 *
 * - `forward`: the new screen slides in 24px from the right (a push, the browser's Forward);
 * - `back`: from the left (Back, Android back, the on-screen Back, "go home" from a screen
 *   outside the tabs);
 * - `tab`: a crossfade, the tab bar staying put while its pill glides;
 * - `walking`: the walking screen rises 24px from the bottom.
 *
 * `null`: no transition (the same screen with another query, the first screen).
 */
export type NavKind = 'forward' | 'back' | 'tab' | 'walking';

/** The three tab screens (TabsLayout). */
export const TAB_PATHS: readonly string[] = ['/', '/walks', '/stats'];

export interface NavChange {
  from: string;
  to: string;
  /** React Router's history action. */
  action: 'POP' | 'PUSH' | 'REPLACE';
  /** POP: how many entries it moved (negative is Back); null when the entry has no index. */
  delta: number | null;
}

const isTab = (path: string) => TAB_PATHS.includes(path);

/** The kind of transition a route change plays, from where it goes and how (see NavKind). */
export function navKind(
  { from, to, action, delta }: NavChange,
  hint?: NavKind | null,
): NavKind | null {
  if (from === to) return null;
  if (hint) return hint;
  if (action === 'POP') return delta !== null && delta > 0 ? 'forward' : 'back';
  if (to === WALKING_PATH) return 'walking';
  if (isTab(from) && isTab(to)) return 'tab';
  // A screen outside the tabs replacing itself with a tab ("Done", "Back to Walk", a guard's
  // redirect) goes back up to it; the intro finishing moves on.
  if (action === 'REPLACE' && isTab(to) && from !== INTRO_PATH) return 'back';
  return 'forward';
}

let hint: NavKind | null = null;

/**
 * Runs `navigate` with the transition it should play when the address alone can't tell, e.g. the
 * on-screen Back on a deep link, which replaces the screen with Walk. The router reads the hint
 * synchronously when history changes, so it applies to that one navigation only.
 */
export function navigateAs(kind: NavKind, navigate: () => void): void {
  hint = kind;
  try {
    navigate();
  } finally {
    hint = null;
  }
}

/** The hint `navigateAs` set, if this navigation is the one it wraps. */
export function currentHint(): NavKind | null {
  return hint;
}
