import type { Loop, Settings, Walk } from '@offlead/core';
import { useCallback, useEffect, useState } from 'react';
import type { OffleadDB } from '../../lib/db/schema';
import { routeSegments } from '../summary/useWalkSummary';
import { markWalkDeleted } from '../walking/draftHints';

export type DetailState =
  | { status: 'loading' }
  | { status: 'missing' }
  | {
      status: 'ready';
      walk: Walk;
      loop: Loop | undefined;
      units: Settings['units'];
      segments: [number, number][][];
    };

/** Loads one finished walk. A draft (still recording) is not a walk yet: "missing". */
export function useWalkDetail(walkId: string, injectedDb?: OffleadDB) {
  const [state, setState] = useState<DetailState>({ status: 'loading' });
  const [deleteFailed, setDeleteFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const db = injectedDb ?? (await import('../../lib/db/schema')).db;
        const walk = await db.walks.get(walkId);
        if (!walk || walk.recording) {
          if (!cancelled) setState({ status: 'missing' });
          return;
        }
        const [loop, settings] = await Promise.all([
          walk.loopId ? db.loops.get(walk.loopId) : undefined,
          db.settings.get('app'),
        ]);
        if (cancelled) return;
        setState({
          status: 'ready',
          walk,
          loop,
          units: settings?.units ?? 'km',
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

  /** Removes the walk from Dexie. Resolves true when it is gone. */
  const remove = useCallback(async (): Promise<boolean> => {
    try {
      const db = injectedDb ?? (await import('../../lib/db/schema')).db;
      // A leftover native journal of this walk is then deleted on launch, not rebuilt.
      markWalkDeleted(walkId);
      const { deleteWalk } = await import('../../lib/db/walks');
      await deleteWalk(db, walkId);
      setDeleteFailed(false);
      return true;
    } catch {
      setDeleteFailed(true);
      return false;
    }
  }, [walkId, injectedDb]);

  return { state, remove, deleteFailed };
}
