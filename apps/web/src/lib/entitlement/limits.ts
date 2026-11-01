// Limits helpers (SPEC decision 75, types.ts FREE_LIMITS).
//
// Pure functions: given a feature count and whether the user is unlocked,
// returns whether the feature is within limits.
import { FREE_LIMITS, LOCKED_FEATURES, type LockedFeature } from './types';

/**
 * How many walks to show in history. Returns the number of walks the user
 * may see (5 when free, the full list when unlocked).
 *
 * The SPEC says: "history beyond the last 5 walks and the stats screen are
 * locked; the last 5 walks are free."
 */
export function canShowWalks(total: number, unlocked: boolean): number {
  if (unlocked) return total;
  return Math.min(total, FREE_LIMITS.walks);
}

/**
 * Whether one more place may be saved. The free version keeps 3 saved places: with 3 already, a
 * fourth is locked (SPEC F8). Editing and deleting a place are never limited.
 */
export function canAddPlace(count: number, unlocked: boolean): boolean {
  return unlocked || count < FREE_LIMITS.places;
}

/** Whether one more loop may be favourited: the free version keeps 3 (SPEC F8). */
export function canAddFavourite(count: number, unlocked: boolean): boolean {
  return unlocked || count < FREE_LIMITS.favourites;
}

/**
 * Whether a feature is accessible given the unlock state.
 * Returns true when the feature is not in the locked list, or when unlocked.
 */
export function isLocked(feature: LockedFeature, unlocked: boolean): boolean {
  if (unlocked) return false;
  return LOCKED_FEATURES.includes(feature);
}
