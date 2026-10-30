// Loop options (T39): well-lit, paved where possible, hot day, fewer likely meeting points.
// Chosen on the loops screen, remembered on this phone (`offlead.loopModes`, which "Delete all
// data" removes with every other `offlead.` key) and sent to the Worker as flags, never with a
// position (decision 67). The Worker adds each option's rules to GraphHopper's model; the hot-day
// option's water stops are worked out here, from the dog pins already on the phone.
import { useCallback, useState } from 'react';
import { LOOP_MODES, type LoopMode } from '@offlead/core';

export const LOOP_MODES_KEY = 'offlead.loopModes';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Each mode once, in `LOOP_MODES` order, ignoring anything unknown. */
export function normalizeLoopModes(modes: readonly unknown[]): LoopMode[] {
  return LOOP_MODES.filter((m) => modes.includes(m));
}

export function readLoopModes(): LoopMode[] {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(LOOP_MODES_KEY) ?? '[]');
    return Array.isArray(parsed) ? normalizeLoopModes(parsed) : [];
  } catch {
    return [];
  }
}

function writeLoopModes(modes: readonly LoopMode[]): void {
  try {
    if (modes.length > 0) storage()?.setItem(LOOP_MODES_KEY, JSON.stringify(modes));
    else storage()?.removeItem(LOOP_MODES_KEY);
  } catch {
    // Not remembered: the options still apply to this screen.
  }
}

/** The options in force, and a setter that remembers them for the next load. */
export function useLoopModes(): [LoopMode[], (modes: readonly LoopMode[]) => void] {
  const [modes, setModes] = useState<LoopMode[]>(readLoopModes);
  const update = useCallback((next: readonly LoopMode[]) => {
    const normal = normalizeLoopModes(next);
    writeLoopModes(normal);
    setModes(normal);
  }, []);
  return [modes, update];
}
