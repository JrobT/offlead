// Favourites (SPEC §11): a saved loop. The loop itself stays in `db.loops`
// (the loops screen stores every loop it shows).
import type { Favourite } from '@offlead/core';
import type { OffleadDB } from './schema';

/** A walk shorter than this asks "Save anyway?" before it is saved (SPEC J3). */
export const SHORT_WALK_SEC = 5 * 60;

export const isShortWalk = (durationSec: number): boolean => durationSec < SHORT_WALK_SEC;

/** Adds a loop to favourites. Saving twice keeps the first `savedAt`. */
export async function addFavourite(
  db: OffleadDB,
  loopId: string,
  now = Date.now(),
): Promise<Favourite> {
  return db.transaction('rw', db.favourites, async () => {
    const existing = await db.favourites.get(loopId);
    if (existing) return existing;
    const favourite: Favourite = { loopId, savedAt: now };
    await db.favourites.put(favourite);
    return favourite;
  });
}

export async function isFavourite(db: OffleadDB, loopId: string): Promise<boolean> {
  return (await db.favourites.get(loopId)) !== undefined;
}
