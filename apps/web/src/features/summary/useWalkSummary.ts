import { DEFAULT_PACE, summariseWalk, type Loop, type Settings, type Walk } from '@offlead/core';
import { useCallback, useEffect, useState } from 'react';
import type { OffleadDB } from '../../lib/db/schema';

export type SummaryState =
  | { status: 'loading' }
  | { status: 'missing' }
  | {
      status: 'ready';
      walk: Walk;
      /** The loop that was walked, when the loops screen stored it. */
      loop: Loop | undefined;
      units: Settings['units'];
      saved: boolean;
      /** The cleaned track as lng/lat segments, for the card's route. */
      segments: [number, number][][];
    };

/** Splits the cleaned track at pauses into drawable lng/lat segments. */
export function routeSegments(walk: Walk): [number, number][][] {
  const clean = summariseWalk({
    track: walk.track,
    startedAt: walk.startedAt,
    endedAt: walk.endedAt,
    pauses: walk.pauses,
    pace: DEFAULT_PACE,
  });
  const cuts = [...clean.breaks, clean.cleanTrack.length];
  const segments: [number, number][][] = [];
  let from = 0;
  for (const to of cuts) {
    if (to - from >= 2) {
      segments.push(clean.cleanTrack.slice(from, to).map((p) => [p.lng, p.lat]));
    }
    from = to;
  }
  return segments;
}

/**
 * Loads the walk for the summary. A walk still marked as recording (the app was
 * closed between "End" and here) is finished first. Dexie is imported here, not
 * at the top, to keep it out of the shell chunk (see settings.ts).
 */
export function useWalkSummary(walkId: string, injectedDb?: OffleadDB) {
  const [state, setState] = useState<SummaryState>({ status: 'loading' });
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const db = injectedDb ?? (await import('../../lib/db/schema')).db;
        const { readWalk } = await import('../../lib/db/walks');
        // A draft's fixes are in chunks: read it whole (schema v2).
        let walk = await readWalk(db, walkId);
        if (walk?.recording) {
          const { finishWalk } = await import('./finishWalk');
          // It ended at its last fix, not when the walker came back (as in RecoveryPrompt).
          walk = await finishWalk(walkId, Math.max(walk.track.at(-1)?.t ?? 0, walk.startedAt), db);
        }
        if (!walk) {
          if (!cancelled) setState({ status: 'missing' });
          return;
        }
        const [loop, settings, favourite] = await Promise.all([
          walk.loopId ? db.loops.get(walk.loopId) : undefined,
          db.settings.get('app'),
          walk.loopId ? db.favourites.get(walk.loopId) : undefined,
        ]);
        if (cancelled) return;
        setState({
          status: 'ready',
          walk,
          loop,
          units: settings?.units ?? 'km',
          saved: favourite !== undefined,
          segments: routeSegments(walk),
        });
      } catch {
        if (!cancelled) setState({ status: 'missing' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [walkId, injectedDb]);

  /** Adds the walked loop to favourites. Resolves true when it is saved. */
  const save = useCallback(async (): Promise<boolean> => {
    if (state.status !== 'ready' || !state.walk.loopId) return false;
    try {
      const db = injectedDb ?? (await import('../../lib/db/schema')).db;
      const { addFavourite } = await import('../../lib/db/favourites');
      await addFavourite(db, state.walk.loopId);
      setSaveError(false);
      setState((s) => (s.status === 'ready' ? { ...s, saved: true } : s));
      return true;
    } catch {
      setSaveError(true);
      return false;
    }
  }, [state, injectedDb]);

  /** Takes the walked loop out of favourites again (the heart pressed twice). */
  const unsave = useCallback(async (): Promise<boolean> => {
    if (state.status !== 'ready' || !state.walk.loopId) return false;
    try {
      const db = injectedDb ?? (await import('../../lib/db/schema')).db;
      await db.favourites.delete(state.walk.loopId);
      setSaveError(false);
      setState((s) => (s.status === 'ready' ? { ...s, saved: false } : s));
      return true;
    } catch {
      setSaveError(true);
      return false;
    }
  }, [state, injectedDb]);

  return { state, save, unsave, saveError };
}
