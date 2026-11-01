// A stand-in for T10's `useLoops`, built from fixtures, so the route options
// screen can be built and tested before the real hook lands. The screen reaches
// it only through useLoopsSource.ts; the merge points that seam at T10's hook.
//
// Dev builds can force a state with `?state=` (loading, ready, partial,
// partial-one, none, offline, busy, error). Without it the fake behaves like
// the real thing on a good day: loading for a moment, then three loops.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Loop } from '@offlead/core';
import type { LoopQuery, LoopsState, UseLoops, UseLoopsResult } from './contract';
import { fixturePins, makeLoops } from './fixtures';
import { bootSearch } from './bootSearch';
import { FORCED_STATES, type ForcedState } from './forcedStates';

/** How long the fake "sniffs" before answering, and how long a shuffle takes. */
export const FAKE_LOADING_MS = 400;
export const FAKE_SHUFFLE_MS = 350;

/** Same switch as the dev pages: dev builds, or VITE_DEV_PAGES=true. */
const devEnabled: boolean = import.meta.env.DEV || import.meta.env.VITE_DEV_PAGES === 'true';

/** `?state=` from the address bar, in dev builds only. */
export function forcedStateFromSearch(search: string): ForcedState | null {
  if (!devEnabled) return null;
  const value = new URLSearchParams(search).get('state');
  return (FORCED_STATES as readonly string[]).includes(value ?? '') ? (value as ForcedState) : null;
}

/**
 * The state the page was opened with. The Walk screen navigates to the loops
 * screen without a query string, so `/?state=busy` is remembered from the first
 * load, and a `?state=` on the loops address itself wins.
 */
const bootState = forcedStateFromSearch(bootSearch);

/** `?pins=1` (dev builds): the fixture loops carry dog spots, for the Play screenshots. */
const fixturePinsOn = devEnabled && new URLSearchParams(bootSearch).get('pins') === '1';

/** The forced state this page load asked for (useLoopsSource picks the fake when there is one). */
export function forcedStateOnLoad(): ForcedState | null {
  return bootState;
}

/** The cool-down `shuffle-busy` reports, in seconds: short, so a test can wait it out. */
export const FAKE_BUSY_RETRY_SEC = 3;

type Phase = ForcedState | 'resolving' | 'shuffle-busy-after';

function stateFor(phase: Phase, loops: Loop[]): LoopsState {
  switch (phase) {
    case 'resolving':
    case 'loading':
      return { status: 'loading' };
    case 'ready':
    case 'shuffle-busy':
      return { status: 'ready', loops };
    case 'partial':
      return { status: 'partial', loops: loops.slice(0, 2), reason: 'too_few_in_window' };
    case 'partial-one':
      return { status: 'partial', loops: loops.slice(0, 1), reason: 'below_quality_bar' };
    case 'none':
      return { status: 'none', reason: 'below_quality_bar' };
    case 'offline':
      return { status: 'offline' };
    case 'busy':
      return { status: 'busy' };
    case 'shuffle-busy-after':
      return { status: 'busy', retryAfterSec: FAKE_BUSY_RETRY_SEC };
    case 'error':
      return { status: 'error' };
  }
}

export const useLoopsFake: UseLoops = (query: LoopQuery | null): UseLoopsResult => {
  const [forced] = useState(() => forcedStateFromSearch(window.location.search) ?? bootState);
  const [phase, setPhase] = useState<Phase>('resolving');
  const [seed, setSeed] = useState(0);
  const [shuffling, setShuffling] = useState(false);
  const timers = useRef(new Set<number>());

  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, ms);
    timers.current.add(id);
  }, []);

  // The query as text, so a new object with the same values doesn't start over.
  const queryKey = query ? JSON.stringify(query) : '';
  useEffect(() => {
    const pending = timers.current;
    if (!queryKey) return;
    if (forced === 'loading') return;
    // A forced state shows straight away; the default takes a moment, like a request.
    later(() => setPhase(forced ?? 'ready'), forced ? 0 : FAKE_LOADING_MS);
    return () => {
      pending.forEach((id) => window.clearTimeout(id));
      pending.clear();
    };
  }, [queryKey, forced, later]);

  const loops = useMemo(() => {
    if (!query) return [];
    const made = makeLoops(query, seed);
    return fixturePinsOn ? made.map((l) => ({ ...l, pins: fixturePins(l) })) : made;
  }, [query, seed]);

  const shuffle = useCallback(() => {
    setShuffling(true);
    later(() => {
      setShuffling(false);
      // The Worker's limit: this shuffle is refused, and the loops are gone from the state.
      if (forced === 'shuffle-busy') return setPhase('shuffle-busy-after');
      setSeed((s) => s + 1);
      // New seeds can find loops where none passed the bar.
      setPhase((p) => (p === 'none' ? 'ready' : p));
    }, FAKE_SHUFFLE_MS);
  }, [later, forced]);

  const retry = useCallback(() => {
    setPhase('loading');
    // Back to ready, and (for shuffle-busy) on new loops: the retry repeats the shuffle.
    later(() => {
      setSeed((s) => s + (forced === 'shuffle-busy' ? 1 : 0));
      setPhase(forced === 'shuffle-busy' ? 'shuffle-busy' : 'ready');
    }, FAKE_LOADING_MS);
  }, [later, forced]);

  return { state: stateFor(phase, loops), shuffle, shuffling, retry };
};
