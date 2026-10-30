import type { Goal, LatLng, Loop, LoopMode, ShortfallReason } from '@offlead/core';

/**
 * The contract between the goal screen (T9), the loops hook (T10) and the
 * route options screen (T11), fixed up front so the three can be built at
 * the same time. Change it only through the orchestrator.
 */

/** Where the start point came from: the phone's location, or a postcode. */
export type StartSource = 'gps' | 'postcode';

/** What the goal screen hands to the route options screen. */
export interface LoopQuery {
  goal: Goal;
  start: LatLng;
  startSource: StartSource;
  /**
   * Loop options (T39), set on the route options screen itself (`useLoopModes`), never by the
   * goal screen. Left out: the usual loops.
   */
  modes?: readonly LoopMode[];
}

/** The route options screen. T9 navigates here with `LoopQuery` as router state. */
export const LOOPS_PATH = '/walk/loops';

/**
 * Every state of `useLoops` (T10). `loops` are already scored, picked,
 * named and saved to Dexie, best first, at most 3.
 */
export type LoopsState =
  | { status: 'loading' }
  | { status: 'ready'; loops: Loop[] }
  /** 1 or 2 passed the quality bar after the one top-up request. */
  | { status: 'partial'; loops: Loop[]; reason: ShortfallReason }
  /** None passed: a first-class state, not an error. */
  | { status: 'none'; reason: ShortfallReason }
  | { status: 'offline' }
  /** The Worker answered 429. */
  | { status: 'busy'; retryAfterSec?: number }
  | { status: 'error' };

export interface UseLoopsResult {
  state: LoopsState;
  /** New seeds; excludes every loop already shown for this query. */
  shuffle: () => void;
  /** True while a shuffle is in flight; `state` keeps the current loops. */
  shuffling: boolean;
  /** Repeat the last request after offline, busy or error. */
  retry: () => void;
}

/** Signature T10 implements in `useLoops.ts`; T11 uses it (with a fake until T10 lands). */
export type UseLoops = (query: LoopQuery | null) => UseLoopsResult;
