// Entitlement adapter selector and re-exports (SPEC decision 75).
//
// Picks the right adapter: fake when `import.meta.env.VITE_BILLING === 'fake'`
// or when not on the Android app, native on the Android app.
//
// Exports everything from the submodules, plus the `isUnlocked()` helper and
// the store actions for direct use.
import { Capacitor } from '@capacitor/core';
import type { BillingAdapter, EntitlementStatus, PurchaseResult, RestoreResult } from './types';
import type { EntitlementState, EntitlementActions, EntitlementStore } from './store';
import { createFakeAdapter } from './fakeAdapter';
import { createNativeAdapter } from './nativeAdapter';
import { getSnapshot, init, purchase, restore, resetStore, subscribe, refresh } from './store';

const STORAGE_KEY = 'offlead.unlock.v1';
/** Dev and e2e only: 'locked' makes the fake billing adapter start as the free version. */
export const FAKE_LOCK_KEY = 'offlead.billing.fake';

function isAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function selectAdapter(): BillingAdapter {
  const billingMode = import.meta.env.VITE_BILLING;
  if (billingMode === 'fake' || !isAndroidApp()) {
    // Off the phone (dev and the e2e suite) everything is unlocked unless a test asks for the free
    // version by setting localStorage 'offlead.billing.fake' to 'locked' before the page loads.
    const locked =
      typeof localStorage !== 'undefined' && localStorage.getItem(FAKE_LOCK_KEY) === 'locked';
    return createFakeAdapter({ owned: !locked });
  }
  return createNativeAdapter();
}

let adapter: BillingAdapter | null = null;

/**
 * Initializes the entitlement system with the correct adapter.
 * Call once at app start (main.tsx or equivalent).
 */
export function initEntitlement(): void {
  adapter = selectAdapter();
  init(adapter);
}

/** Whether the user currently has Offlead unlocked. */
export function isUnlocked(): boolean {
  return getSnapshot().unlocked;
}

/**
 * A minimal store interface for direct use without React.
 * Combines state and actions in one object.
 */
export function getStore(): EntitlementStore {
  return {
    ...getSnapshot(),
    refresh: () => refresh(),
    purchase: () => purchase(),
    restore: () => restore(),
  };
}

export { getSnapshot, subscribe, resetStore, purchase, restore, refresh, STORAGE_KEY, adapter };

export type {
  BillingAdapter,
  EntitlementStatus,
  EntitlementState,
  EntitlementActions,
  EntitlementStore,
  PurchaseResult,
  RestoreResult,
};
export { createFakeAdapter, type FakeAdapterOptions } from './fakeAdapter';
export { createNativeAdapter } from './nativeAdapter';
export { canShowWalks, withinPlacesLimit, withinFavouritesLimit, isLocked } from './limits';
export { LOCKED_FEATURES, FREE_LIMITS, UNLOCK_PRODUCT_ID, type LockedFeature } from './types';
