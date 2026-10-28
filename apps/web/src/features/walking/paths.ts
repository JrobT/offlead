import type { LatLng, Loop } from '@offlead/core';

/**
 * The walking screen's route. The loops screen's Start button navigates here
 * with `WalkingRouteState`. A reload or relaunch arrives with no state: the
 * screen then offers to resume the draft walk from Dexie.
 */
export const WALKING_PATH = '/walk/active';

export interface WalkingRouteState {
  loopId: string;
  loop: Loop;
  /** Where the walk starts (the loops screen's start point); defaults to `loop.start`. */
  start?: LatLng;
}

/** The summary screen. `finishWalk` has saved the walk before navigating here. */
export const SUMMARY_PATH = '/walk/summary/:walkId';
export const summaryPath = (walkId: string) => `/walk/summary/${encodeURIComponent(walkId)}`;
