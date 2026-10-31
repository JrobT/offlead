/**
 * The contract for Offlead Unlock (SPEC decision 75, DESIGN section 11). One
 * place decides whether the app is unlocked; the paywall, the locks and the
 * billing adapters all speak these types.
 */

/** The product id in Google Play Console (a one-time, non-consumable in-app product). */
export const UNLOCK_PRODUCT_ID = 'offlead_unlock';

/** Each thing behind the unlock (plan.md section 3, D1). Way home is never in this list: safety stays free. */
export const LOCKED_FEATURES = [
  'offlead-badges', // off-lead likely badges, dog-spot pins and the rules layer
  'loop-options', // well-lit, paved, hot day, fewer likely meeting points
  'share-layouts', // share-card layouts 2 and 3, and the photo on the card
  'history', // walk history beyond the last 5 walks
  'stats', // the stats screen
  'places', // saved places and favourites beyond 3
  'gpx', // GPX export, one walk and all walks
  'loop-link', // send a loop in a link
] as const;
export type LockedFeature = (typeof LOCKED_FEATURES)[number];

/** What the free version keeps without paying. */
export const FREE_LIMITS = {
  /** Walks shown in history. Older walks stay on the phone; they are just not listed until unlocked. */
  walks: 5,
  /** Saved places, and favourite loops, in total each. */
  places: 3,
  favourites: 3,
} as const;

/** `unknown` until the adapter has answered once (the app reads the cached answer first). */
export type EntitlementStatus = 'unknown' | 'free' | 'unlocked';

export type PurchaseResult =
  | { kind: 'success' }
  | { kind: 'pending' } // a slow payment method: Google confirms later
  | { kind: 'cancelled' } // the walker closed Google's sheet: say nothing
  | { kind: 'failed' } // "That didn't go through. You haven't been charged."
  | { kind: 'offline' }; // Play is unreachable

export type RestoreResult = { kind: 'found' } | { kind: 'not-found' } | { kind: 'offline' };

/** What a billing adapter (the native Play Billing one, or the fake one for dev, tests and e2e) must do. */
export interface BillingAdapter {
  /** Does this Google account own the unlock? Reads Play (or the fake) now. */
  queryOwned(): Promise<boolean>;
  /** The localised price from Play, for example "£4.99"; null when Play cannot answer. */
  getPrice(): Promise<string | null>;
  /** Start Google's purchase sheet. Acknowledges the purchase within Play's 3 days on success. */
  purchase(): Promise<PurchaseResult>;
  /** Re-check what the Google account owns (Restore purchase). */
  restore(): Promise<RestoreResult>;
}
