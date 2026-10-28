import type { LatLng, Loop, Walk } from '@offlead/core';
import { useEffect, useRef, useState } from 'react';
import { db } from '../../lib/db/schema';
import { geo } from '../../lib/platform/geo';
import type { WalkingRouteState } from './paths';
import { findDrafts, recoverJournals } from './recovery';
import type { RecordingPlan } from './useRecorder';

export type WalkingEntry =
  | { kind: 'checking' }
  /** Nothing to record and nothing to resume: back to Walk. */
  | { kind: 'leave' }
  /** A draft is waiting: "Resume or save your walk?". */
  | { kind: 'prompt'; draft: Walk; loop: Loop | null }
  | { kind: 'record'; plan: RecordingPlan };

/** Router state that really is a `WalkingRouteState`, or null (a relaunch has none). */
export function readWalkingState(state: unknown): WalkingRouteState | null {
  if (typeof state !== 'object' || state === null) return null;
  const s = state as Record<string, unknown>;
  const loop = s.loop as Record<string, unknown> | null | undefined;
  const at = (v: unknown): v is LatLng =>
    typeof v === 'object' &&
    v !== null &&
    Number.isFinite((v as LatLng).lat) &&
    Number.isFinite((v as LatLng).lng);
  if (typeof s.loopId !== 'string' || typeof loop !== 'object' || loop === null) return null;
  if (typeof loop.geometry !== 'string' || typeof loop.id !== 'string' || !at(loop.start)) {
    return null;
  }
  return {
    loopId: s.loopId,
    loop: loop as unknown as Loop,
    ...(at(s.start) ? { start: s.start } : {}),
  };
}

const USED_KEY = 'offlead.walking.used';

/**
 * A history entry's router state starts one walk. Going back to it after the
 * walk was finished (Back from the summary) must not start another, so each
 * entry's key is remembered for the tab's session. A reload keeps the key and
 * finds the draft instead.
 */
function usedKeys(): string[] {
  try {
    const raw = sessionStorage.getItem(USED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

function markUsed(key: string): void {
  try {
    sessionStorage.setItem(USED_KEY, JSON.stringify([...usedKeys().slice(-20), key]));
  } catch {
    // Private mode: the draft check still protects a reload.
  }
}

async function loopFor(draft: Walk, fallback: Loop | undefined): Promise<Loop | null> {
  if (!draft.loopId) return null;
  if (fallback && fallback.id === draft.loopId) return fallback;
  return (await db.loops.get(draft.loopId)) ?? null;
}

/**
 * Decides what the walking screen does on arrival: first fold any native
 * journals into their drafts (and delete orphans), then offer to resume a
 * draft if there is one, otherwise start the walk the loops screen asked for.
 */
export function useWalkingEntry(
  state: unknown,
  locationKey: string,
): {
  entry: WalkingEntry;
  resume: (draft: Walk, loop: Loop | null) => void;
} {
  const [entry, setEntry] = useState<WalkingEntry>({ kind: 'checking' });
  const decided = useRef(false);
  useEffect(() => {
    // StrictMode runs this twice; one decision is enough (and marking the key used twice
    // would make the second look like a repeat).
    if (decided.current) return;
    decided.current = true;
    void (async () => {
      const route = readWalkingState(state);
      try {
        await recoverJournals(db, geo.journal);
        const [draft] = await findDrafts(db);
        if (draft) {
          setEntry({ kind: 'prompt', draft, loop: await loopFor(draft, route?.loop) });
          return;
        }
      } catch (error) {
        console.warn('[walking] could not check for a walk in progress', error);
      }
      if (!route || usedKeys().includes(locationKey)) {
        setEntry({ kind: 'leave' });
        return;
      }
      markUsed(locationKey);
      setEntry({
        kind: 'record',
        plan: { kind: 'start', loop: route.loop, start: route.start ?? route.loop.start },
      });
    })();
  }, [state, locationKey]);

  return {
    entry,
    resume: (draft, loop) => setEntry({ kind: 'record', plan: { kind: 'resume', draft, loop } }),
  };
}
