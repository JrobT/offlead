import type { UseLoops } from './contract';
import { forcedStateOnLoad, useLoopsFake } from './useLoops.fake';
import { useLoops as useRealLoops } from './useLoops';

/**
 * The one seam between the route options screen and where loops come from: T10's real hook,
 * except in dev builds opened with `?state=` (loading, ready, busy, ...), which use the fake
 * so the e2e tests and the dev can reach every state without a Worker. It is chosen once,
 * when the page loads, so a screen never switches hooks while it is mounted.
 */
export const useLoops: UseLoops = forcedStateOnLoad() ? useLoopsFake : useRealLoops;
