// Opening a loop link (plan §3): the loop is in the address fragment, `#/loop=...`. This file
// reads it and takes it out of the address at once, so nothing that reads the address later
// (the router, a reload, a copied URL, a screenshot of the bar) ever sees it. A fragment is
// never sent to a server, and it is never logged or counted either: no counter, no console
// line, no error message below mentions it. It is imported first in `main.tsx`, ahead of
// every other module, because the first thing to read `location` should find it clean.
import { decodeLoopFragment, type LoopLinkProblem, type SharedLoop } from './loopLink';

/** The shared-loop screen's route. The address never carries the loop itself. */
export const SHARED_LOOP_PATH = '/walk/shared';

/** What opening a link gave: the loop, or why it did not open. */
export type SharedLoopArrival =
  { loop: SharedLoop; problem?: undefined } | { loop?: undefined; problem: LoopLinkProblem };

/**
 * Reads a loop link from `location.hash` and removes the fragment from the address, keeping
 * the page's path, query and history state as they were. Null when the fragment is not a
 * loop link (it is then left alone: another feature may own it).
 */
export function takeSharedLoopFromAddress(): SharedLoopArrival | null {
  if (typeof window === 'undefined') return null;
  const decoded = decodeLoopFragment(window.location.hash);
  if (!decoded) return null;
  try {
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, '', `${pathname}${search}`);
  } catch {
    // A sandbox that refuses replaceState: the fragment stays in the bar, but it is only ever
    // read here, and nothing sends it anywhere.
  }
  return decoded.ok ? { loop: decoded.loop } : { problem: decoded.problem };
}

let arrival: SharedLoopArrival | null = takeSharedLoopFromAddress();

/** The link the page was opened with, once: the second call gets null. */
export function takeBootArrival(): SharedLoopArrival | null {
  const taken = arrival;
  arrival = null;
  return taken;
}
