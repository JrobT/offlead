// Contract stub (Orchestrator). T13 builds the nudge and the way-home offer;
// T12 renders it on the walking screen with these props and owns the
// OffRouteDetector wiring.
import type { OffRouteUpdate, Position } from '@offlead/core';

export type WayHomeState =
  | { status: 'idle' }
  | { status: 'loading' }
  /** The way home now replaces the remaining loop on the map. */
  | { status: 'active'; coordinates: Position[]; distanceMeters: number }
  | { status: 'error' };

export interface OffRouteNudgeProps {
  /** The detector's latest update; null before the first fix. */
  update: OffRouteUpdate | null;
  /** True from the detector's `offerWayHome` event until back on route or dismissed. */
  offerWayHome: boolean;
  wayHome: WayHomeState;
  onFindWayHome: () => void;
  onDismiss: () => void;
}

export function OffRouteNudge(props: OffRouteNudgeProps) {
  void props;
  return null;
}
