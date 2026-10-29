// `find` works out a way from the walker back to where the walk began, on the
// phone (SPEC decision 67, core `wayHome`): round the loop on screen the
// shorter way, or back along their own track on a free walk. It is instant and
// works offline; no position leaves the phone. The state is idle until found,
// then active; T12 draws the active coordinates in place of the remaining loop.
import { wayHome as findWayHome, type WayHomeInput, type WayHomeOptions } from '@offlead/core';
import { useCallback, useState } from 'react';
import type { WayHomeState } from './OffRouteNudge';

export interface UseWayHomeResult {
  wayHome: WayHomeState;
  /** Works out the way home and shows it. */
  find: (input: WayHomeInput, options?: WayHomeOptions) => void;
  /** Back to idle (back on route, or dismissed). */
  reset: () => void;
}

const IDLE: WayHomeState = { status: 'idle' };

export function useWayHome(): UseWayHomeResult {
  const [wayHome, setWayHome] = useState<WayHomeState>(IDLE);

  const find = useCallback((input: WayHomeInput, options?: WayHomeOptions) => {
    const way = findWayHome(input, options);
    setWayHome({
      status: 'active',
      coordinates: way.coordinates,
      distanceMeters: way.distanceMeters,
      durationSeconds: way.durationSeconds,
      straightMeters: way.straightMeters,
    });
  }, []);

  const reset = useCallback(() => setWayHome(IDLE), []);

  return { wayHome, find, reset };
}
