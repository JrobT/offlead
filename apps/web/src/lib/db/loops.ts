// Saved loops (SPEC §11): every loop the loops screen shows is stored, with its exact start
// point (often home). The SPEC keeps a loop only if it was walked or favourited; the rest are
// purged after 7 days (privacy audit PRIV-05).
import type { OffleadDB } from './schema';

/** A loop that nobody walked or saved goes after this long. */
export const LOOP_RETENTION_MS = 7 * 86_400_000;

/**
 * Deletes loops created more than 7 days ago unless a walk (finished or still recording)
 * or a favourite points at them. Returns how many went. Safe to call at any time and as often
 * as you like: it reads the `createdAt` index and touches nothing else.
 */
export async function purgeStaleLoops(db: OffleadDB, now = Date.now()): Promise<number> {
  return db.transaction('rw', db.loops, db.walks, db.favourites, async () => {
    const stale = await db.loops
      .where('createdAt')
      .below(now - LOOP_RETENTION_MS)
      .primaryKeys();
    const doomed: string[] = [];
    for (const id of stale) {
      const [walked, favourite] = await Promise.all([
        db.walks.where('loopId').equals(id).count(),
        db.favourites.get(id),
      ]);
      if (walked === 0 && !favourite) doomed.push(id);
    }
    if (doomed.length > 0) await db.loops.bulkDelete(doomed);
    return doomed.length;
  });
}

/** App start: purge on the app's own database, which loads on demand like lib/settings. Never throws. */
export async function purgeStaleLoopsOnStart(): Promise<void> {
  try {
    await purgeStaleLoops((await import('./schema')).db);
  } catch {
    // The database is blocked or missing; the next launch tries again.
  }
}
