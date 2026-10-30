// Opening a loop link (plan §3): the loop is in the address fragment, `#/loop=...`. This file
// takes it out of the address at once, so nothing that reads the address later (the router, a
// reload, a copied URL, a screenshot of the bar) ever sees it. A fragment is never sent to a
// server, and it is never logged or counted either: no counter, no console line mentions it.
// It is imported first in `main.tsx`, ahead of every other module, because the first thing to
// read `location` should find it clean. It only cuts the fragment out: decoding it
// (`loopLink.ts`) happens in the lazy shared-loop screen, so the decoder stays out of the
// first load (SPEC §13 budget).

/** The shared-loop screen's route. The address never carries the loop itself. */
export const SHARED_LOOP_PATH = '/walk/shared';

/** What starts a loop link's fragment. */
export const LOOP_FRAGMENT_PREFIX = '#/loop=';

/**
 * Takes a loop link's payload (what follows `#/loop=`) out of the address, keeping the page's
 * path, query and history state as they were. Null when the fragment is not a loop link (it is
 * then left alone: another feature may own it). The payload is not checked here.
 */
export function takeLoopPayloadFromAddress(): string | null {
  if (typeof window === 'undefined') return null;
  const { hash, pathname, search } = window.location;
  if (!hash.startsWith(LOOP_FRAGMENT_PREFIX)) return null;
  try {
    window.history.replaceState(window.history.state, '', `${pathname}${search}`);
  } catch {
    // A sandbox that refuses replaceState: the fragment stays in the bar, but it is only ever
    // read here, and nothing sends it anywhere.
  }
  return hash.slice(LOOP_FRAGMENT_PREFIX.length);
}

let bootPayload: string | null = takeLoopPayloadFromAddress();

/** The link the page was opened with, once: the second call gets null. */
export function takeBootPayload(): string | null {
  const taken = bootPayload;
  bootPayload = null;
  return taken;
}
