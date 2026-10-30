// The "My places" store: what the screens read and write. Dexie is the source of truth; this
// keeps the list in memory and publishes it, so the map layer, the place dialog and Settings all
// see a change at once (like lib/settings.ts). The app database loads on first use, so Dexie
// stays out of the shell chunk (SPEC §13); tests pass their own.
import type { Place } from '@offlead/core';
import { useEffect, useSyncExternalStore } from 'react';
import { addPlace, listPlaces, relabelPlace, removePlace, type AddPlaceResult } from './db/places';
import type { OffleadDB } from './db/schema';

async function appDatabase(): Promise<OffleadDB> {
  return (await import('./db/schema')).db;
}

const NONE: readonly Place[] = [];
let current: readonly Place[] | null = null;
const listeners = new Set<() => void>();

function publish(next: readonly Place[] | null): void {
  current = next;
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** Reads the places from the database and publishes them. */
export async function loadPlaces(database?: OffleadDB): Promise<readonly Place[]> {
  const db = database ?? (await appDatabase());
  const places = await listPlaces(db);
  publish(places);
  return places;
}

/** Adds a place and publishes the new list. */
export async function savePlace(
  input: { lat: number; lng: number; label: string },
  database?: OffleadDB,
): Promise<AddPlaceResult> {
  const db = database ?? (await appDatabase());
  const result = await addPlace(db, input);
  if (result.status === 'added') await loadPlaces(db);
  return result;
}

/** Changes a place's label and publishes the new list. False when it could not be changed. */
export async function renamePlace(
  id: string,
  label: string,
  database?: OffleadDB,
): Promise<boolean> {
  const db = database ?? (await appDatabase());
  const saved = await relabelPlace(db, id, label);
  if (saved) await loadPlaces(db);
  return saved !== undefined;
}

/** Deletes a place and publishes the new list. */
export async function deletePlace(id: string, database?: OffleadDB): Promise<void> {
  const db = database ?? (await appDatabase());
  await removePlace(db, id);
  await loadPlaces(db);
}

/** Forgets what is held in memory (after "Delete all data", and between tests). */
export function resetPlaces(): void {
  publish(null);
}

/**
 * The walker's places, oldest first. `loaded` is false until the first read; a screen that
 * only draws them can treat that as "none yet". The first screen to use it starts the read.
 */
export function usePlaces(): { places: readonly Place[]; loaded: boolean } {
  const places = useSyncExternalStore(subscribe, () => current);
  const loaded = places !== null;
  useEffect(() => {
    if (current === null) void loadPlaces().catch(() => undefined);
  }, []);
  return { places: places ?? NONE, loaded };
}
