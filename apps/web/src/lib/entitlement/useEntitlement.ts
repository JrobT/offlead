// React hook for entitlement (SPEC decision 75).
//
// Returns the current entitlement state and actions via `useSyncExternalStore`,
// so the UI stays in sync with the store without re-renders from other
// components modifying it.
import { useEffect, useSyncExternalStore } from 'react';
import type { EntitlementActions, EntitlementState } from './store';
import { getSnapshot, subscribe } from './store';

export interface UseEntitlementReturn extends EntitlementState {
  purchase: EntitlementActions['purchase'];
  restore: EntitlementActions['restore'];
  refresh: EntitlementActions['refresh'];
}

/**
 * A React hook that returns the current entitlement state and actions.
 *
 * Usage:
 * ```tsx
 * const { status, unlocked, price, purchase, restore, refresh } = useEntitlement();
 * ```
 */
export function useEntitlement(): UseEntitlementReturn {
  const state = useSyncExternalStore(subscribe, getSnapshot, () => ({
    status: 'unknown' as const,
    unlocked: false,
    price: null,
  }));

  return {
    ...state,
    purchase: storePurchase,
    restore: storeRestore,
    refresh: storeRefresh,
  };
}

// Re-export the store actions so the hook is self-contained.
import {
  purchase as storePurchase,
  restore as storeRestore,
  refresh as storeRefresh,
} from './store';
