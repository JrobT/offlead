/**
 * Tiny external store for the paywall open/close lifecycle (DESIGN.md section 11).
 *
 * Tracks which control (feature) opened the paywall, exposes whether it is
 * open, and returns focus to the opener on close.
 */

import { useSyncExternalStore } from 'react';
import type { LockedFeature } from '../../lib/entitlement/types';

export type { LockedFeature };

interface PaywallState {
  /** Whether the paywall sheet is visible. */
  open: boolean;
  /** The feature that last opened the paywall (or null if closed). */
  feature: LockedFeature | null;
  /** Counts opens, so each open can mount fresh sheet state. */
  session: number;
}

type Listener = (state: PaywallState) => void;

const initial: PaywallState = { open: false, feature: null, session: 0 };

let state: PaywallState = initial;
const listeners = new Set<Listener>();

function setState(next: PaywallState): void {
  state = next;
  for (const listener of listeners) {
    listener(state);
  }
}

/**
 * Open the paywall for a locked feature.
 * @param feature - The feature that was tapped (from LOCKED_FEATURES).
 */
export function openPaywall(feature: LockedFeature): void {
  setState({ open: true, feature, session: state.session + 1 });
}

/**
 * Close the paywall and clear the current feature.
 * Called by the paywall sheet on success, cancellation, or failure.
 */
export function closePaywall(): void {
  setState({ open: false, feature: null, session: state.session });
}

/**
 * Subscribe to paywall open/close state.
 * @param listener - Called on every state change.
 * @returns Unsubscribe function.
 */
function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Read the paywall state synchronously.
 */
function getSnapshot(): PaywallState {
  return state;
}

/**
 * React hook: whether the paywall is open and which feature opened it.
 * Uses `useSyncExternalStore` so it works with concurrent rendering.
 *
 * @returns `{ open, feature }` - whether the paywall is open and the feature.
 */
export function usePaywall(): PaywallState {
  return useSyncExternalStore(subscribe, getSnapshot, () => initial);
}
