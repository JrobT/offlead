// The storage every e2e test starts with (playwright.config.ts `use.storageState`), and the
// variants a spec opts into with `test.use({ storageState: ... })`.
//
// - Return visit: the intro (SPEC J1 step 1, T34) has been seen.
// - Fast motion (src/app/e2eMotion.ts, DESIGN.md §5 "Fast motion, for e2e"): screens cut instead
//   of running a View Transition, and every animation ends at once on its end state, so the specs
//   that are not about motion stop paying for it on CI's 2 software-rendering vCPUs. Specs about
//   motion itself (a transition, a frame mid-animation, a duration, a `settled` state reached
//   over time) use `realMotion`.
import { E2E_MOTION_FAST, E2E_MOTION_KEY } from '../src/app/e2eMotionFlag';
import { INTRO_SEEN_KEY } from '../src/features/walk/intro';

const origin = `http://localhost:${Number(process.env.PORT ?? 5173)}`;

type Item = { name: string; value: string };

function state(...localStorage: Item[]) {
  return { cookies: [], origins: localStorage.length ? [{ origin, localStorage }] : [] };
}

const SEEN: Item = { name: INTRO_SEEN_KEY, value: '1' };
const FAST: Item = { name: E2E_MOTION_KEY, value: E2E_MOTION_FAST };

/** The default (playwright.config.ts): a return visit, with fast motion. */
export const returnVisit = state(SEEN, FAST);
/** A first visit (the intro shows), with fast motion. */
export const firstVisit = state(FAST);
/** A return visit with the app's real motion: for specs that test motion. */
export const realMotion = state(SEEN);
/** A first visit with the app's real motion. */
export const firstVisitRealMotion = state();
