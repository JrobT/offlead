import type { Favourite, Loop, Settings, Walk } from '@offlead/core';
import { useEffect, useState } from 'react';
import type { OffleadDB } from '../../lib/db/schema';

export interface FavouriteEntry {
  favourite: Favourite;
  /** The saved loop; may be gone from `db.loops`. */
  loop: Loop | undefined;
  /** The most recent walk of this loop, when there is one. */
  latestWalkId: string | undefined;
}

export type HistoryState =
  | { status: 'loading' }
  | { status: 'failed' }
  | {
      status: 'ready';
      /** Finished walks, newest first. */
      walks: Walk[];
      /** Loop names by id, for walk rows. */
      loops: Map<string, Loop>;
      favourites: FavouriteEntry[];
      units: Settings['units'];
    };

/**
 * Loads the Walks tab. Dexie is imported on demand so it stays out of the shell
 * chunk (see settings.ts); tests pass a database in.
 */
export function useWalkHistory(injectedDb?: OffleadDB): HistoryState {
  const [state, setState] = useState<HistoryState>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const db = injectedDb ?? (await import('../../lib/db/schema')).db;
        const { finishedWalks } = await import('../../lib/db/walks');
        const [walks, favs, settings] = await Promise.all([
          finishedWalks(db),
          db.favourites.orderBy('savedAt').reverse().toArray(),
          db.settings.get('app'),
        ]);
        const ids = new Set<string>();
        for (const w of walks) if (w.loopId) ids.add(w.loopId);
        for (const f of favs) ids.add(f.loopId);
        const loopRows = await db.loops.bulkGet([...ids]);
        const loops = new Map<string, Loop>();
        for (const l of loopRows) if (l) loops.set(l.id, l);
        const latest = new Map<string, string>();
        for (const w of walks) if (w.loopId && !latest.has(w.loopId)) latest.set(w.loopId, w.id);
        if (cancelled) return;
        setState({
          status: 'ready',
          walks,
          loops,
          favourites: favs.map((favourite) => ({
            favourite,
            loop: loops.get(favourite.loopId),
            latestWalkId: latest.get(favourite.loopId),
          })),
          units: settings?.units ?? 'km',
        });
      } catch {
        if (!cancelled) setState({ status: 'failed' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [injectedDb]);
  return state;
}
