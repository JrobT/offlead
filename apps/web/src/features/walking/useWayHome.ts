// Contract stub (Orchestrator). T13 implements it: `find` calls the Worker's
// POST /route-home and moves through the WayHomeState union; `reset` returns
// to idle (back on route, or the walker dismissed it). T12 calls it from the
// walking screen and draws `active` coordinates in place of the remaining loop.
import type { LatLng } from '@offlead/core';
import type { WayHomeState } from './OffRouteNudge';

export interface UseWayHomeResult {
  wayHome: WayHomeState;
  find: (from: LatLng, to: LatLng) => void;
  reset: () => void;
}

export function useWayHome(): UseWayHomeResult {
  return { wayHome: { status: 'idle' }, find: () => {}, reset: () => {} };
}
