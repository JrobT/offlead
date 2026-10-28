// `parksSeen` helpers (SPEC §11). A park is "new" exactly once: the first walk
// that passes it creates its record, every later walk only adds a visit.
import { applyParksSeen, type ParkSeen } from '@offlead/core';
import type { OffleadDB } from './schema';

/**
 * Records the parks a walk passed. Call inside a transaction that includes
 * `db.parksSeen` (finishWalk does). Returns the parks that were new.
 */
export async function recordParksPassed(
  db: OffleadDB,
  parksPassed: readonly string[],
  at: number,
): Promise<string[]> {
  if (parksPassed.length === 0) return [];
  const existing = await db.parksSeen.bulkGet([...new Set(parksPassed)]);
  const { updated, newParks } = applyParksSeen(
    existing.filter((p): p is ParkSeen => p !== undefined),
    parksPassed,
    at,
  );
  await db.parksSeen.bulkPut(updated);
  return newParks;
}

/** How many different parks this install has seen. */
export function countParksSeen(db: OffleadDB): Promise<number> {
  return db.parksSeen.count();
}
