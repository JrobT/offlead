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
 * Whether the saved places count is within the user's limit.
 * The SPEC says: "saved places and favourites beyond 3" are locked; "3
 * saved places are free."
 */
export function withinPlacesLimit(count: number, unlocked: boolean): boolean {
  if (unlocked) return true;
  return count <= FREE_LIMITS.places;
}

/**
 * Whether the favourites count is within the user's limit.
 * The SPEC says: "favourites beyond 3" are locked; "3 favourites are free."
 */
export function withinFavouritesLimit(count: number, unlocked: boolean): boolean {
  if (unlocked) return true;
  return count <= FREE_LIMITS.favourites;
}

/**
 * Whether a feature is accessible given the unlock state.
 * Returns true when the feature is not in the locked list, or when unlocked.
 */
export function isLocked(feature: LockedFeature, unlocked: boolean): boolean {
  if (unlocked) return false;
  return LOCKED_FEATURES.includes(feature);
}
