// `find` asks the Worker (POST /route-home) for a walking route from the
// walker's position back to the start, and moves through the WayHomeState
// union: idle, loading, then active or error. T12 draws `active` coordinates in
// place of the remaining loop.
//
// Every failure (offline, the Worker's "busy" 429/503, a timeout, a bad answer)
// ends in the one `error` state: the nudge offers the same "Try again" for all
// of them, and the Worker rate-limits retries. Positions are sent once, in the
// request body, and never kept, logged or put in a URL.
import { RouteHomeResponseSchema, type LatLng } from '@offlead/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { postJson } from '../../lib/api/client';
import type { WayHomeState } from './OffRouteNudge';

export interface UseWayHomeResult {
  wayHome: WayHomeState;
  /** Starts a request; ignored while one is already in flight. */
  find: (from: LatLng, to: LatLng) => void;
  /** Cancels any request and returns to idle (back on route, or dismissed). */
  reset: () => void;
}

/** The Worker's own deadline is 8 s; give the network a little more. */
export const WAY_HOME_TIMEOUT_MS = 12_000;

const IDLE: WayHomeState = { status: 'idle' };

export function useWayHome(): UseWayHomeResult {
  const [wayHome, setWayHome] = useState<WayHomeState>(IDLE);
  const inFlight = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    inFlight.current?.abort();
    inFlight.current = null;
  }, []);

  const find = useCallback((from: LatLng, to: LatLng) => {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setWayHome({ status: 'loading' });
    postJson('/route-home', { from, to }, RouteHomeResponseSchema, {
      signal: controller.signal,
      timeoutMs: WAY_HOME_TIMEOUT_MS,
    }).then(
      (route) => {
        if (controller.signal.aborted) return;
        inFlight.current = null;
        setWayHome({
          status: 'active',
          coordinates: route.coordinates,
          distanceMeters: route.distanceMeters,
        });
      },
      () => {
        if (controller.signal.aborted) return;
        inFlight.current = null;
        setWayHome({ status: 'error' });
      },
    );
  }, []);

  const reset = useCallback(() => {
    cancel();
    setWayHome(IDLE);
  }, [cancel]);

  useEffect(() => cancel, [cancel]);

  return { wayHome, find, reset };
}
