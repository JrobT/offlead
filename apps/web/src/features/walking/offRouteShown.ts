// What the walking screen says about being off the route, from the recorder's view.
//
// Decision 67 starts a loop at its point nearest the walker, which can be a few hundred metres
// from where they stand. So a walk can have a leg out to the loop and a leg back from it, and
// neither is "off route":
//
// - Out: the recorder feeds its off-route detector only once the walker has joined the loop
//   (progress leaves `locating`), so the walk out says nothing. Held here too, in case.
// - Back: once the loop is done (`loopDone`: within its last 100 m, and progress holds as they
//   leave it), the walk back to where they began says nothing either: no "Back this way", no
//   haptic, no way-home offer. Auto-end still fires when they get there.
//
// While a way home is being followed, the detector follows that line instead, and what it says
// is shown as before.
import { loopDone, type OffRouteUpdate } from '@offlead/core';
import type { RecorderView } from './WalkRecorder';

export interface ShownOffRoute {
  /** The detector's update to show, or null to show nothing. */
  update: OffRouteUpdate | null;
  offerWayHome: boolean;
  /** The loop is done and the walker is free to head back (nothing is said about the loop). */
  homeward: boolean;
}

export function shownOffRoute(
  view: Pick<RecorderView, 'offRoute' | 'offerWayHome' | 'progress' | 'wayHomeLine'>,
): ShownOffRoute {
  const following = view.wayHomeLine !== null;
  const homeward = !following && loopDone(view.progress);
  const joining = !following && view.progress?.phase === 'locating';
  if (homeward || joining) return { update: null, offerWayHome: false, homeward };
  return { update: view.offRoute, offerWayHome: view.offerWayHome, homeward: false };
}
