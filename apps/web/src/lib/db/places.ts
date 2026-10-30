// "My places" (plan §3): the walker's private pins, kept in the `places` table on this phone and
// nowhere else. Plain functions over a database, so a test can pass its own; the screens use the
// store in lib/places.ts. Places are added, renamed and removed from the screens, never from a
// walk's location callbacks (on Android those run natively while the page is frozen).
import { cleanPlaceLabel, isValidPlace, MAX_PLACES, uuidv7, type Place } from '@offlead/core';
import type { OffleadDB } from './schema';

/** Every place, oldest first (the order they are written to a file). */
export function listPlaces(db: OffleadDB): Promise<Place[]> {
  return db.places.orderBy('createdAt').toArray();
}

export type AddPlaceResult =
  { status: 'added'; place: Place } | { status: 'full' } | { status: 'invalid' };

/**
 * Adds a place at a position with the walker's own label. `invalid` for a label that is empty
 * once cleaned or a position off the globe; `full` at `MAX_PLACES` (nothing is dropped to make
 * room: the walker deletes one).
 */
export async function addPlace(
  db: OffleadDB,
  input: { lat: number; lng: number; label: string },
  now = Date.now(),
  id = uuidv7(),
): Promise<AddPlaceResult> {
  const label = cleanPlaceLabel(input.label);
  const place: Place = { id, lat: input.lat, lng: input.lng, label, createdAt: now };
  if (!isValidPlace(place)) return { status: 'invalid' };
  return db.transaction('rw', db.places, async () => {
    if ((await db.places.count()) >= MAX_PLACES) return { status: 'full' } as const;
    await db.places.put(place);
    return { status: 'added', place } as const;
  });
}

/** Changes a place's label. Undefined when there is no such place or the label is empty. */
export async function relabelPlace(
  db: OffleadDB,
  id: string,
  label: string,
): Promise<Place | undefined> {
  const clean = cleanPlaceLabel(label);
  if (!clean) return undefined;
  return db.transaction('rw', db.places, async () => {
    const place = await db.places.get(id);
    if (!place) return undefined;
    const next = { ...place, label: clean };
    await db.places.put(next);
    return next;
  });
}

export async function removePlace(db: OffleadDB, id: string): Promise<void> {
  await db.places.delete(id);
}
