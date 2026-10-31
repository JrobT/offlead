// Native billing adapter (SPEC decision 75).
//
// Registers a Capacitor plugin called 'Billing' and maps its return values to
// the BillingAdapter contract. On the web, every call rejects as unimplemented.
import { registerPlugin } from '@capacitor/core';
import type { BillingAdapter, PurchaseResult, RestoreResult } from './types';

/** Internal plugin interface as the native half exposes it. */
interface BillingPlugin {
  queryOwned(): Promise<{ owned: boolean }>;
  getPrice(): Promise<{ price: string | null }>;
  purchase(): Promise<{ result: string }>;
  restore(): Promise<{ result: string }>;
}

/** Window events the billing plugin fires (they reach a frozen page too). */
export const PURCHASE_EVENT = 'offleadbillingpurchase';
export const RESTORE_EVENT = 'offleadbillingrestore';

const Billing = registerPlugin<BillingPlugin>('Billing');

/**
 * Maps a string result from the native plugin to the typed PurchaseResult.
 * The native side returns lowercase strings; this normalises them.
 */
function mapPurchaseResult(value: string): PurchaseResult {
  switch (value) {
    case 'success':
      return { kind: 'success' };
    case 'pending':
      return { kind: 'pending' };
    case 'cancelled':
      return { kind: 'cancelled' };
    case 'failed':
      return { kind: 'failed' };
    case 'offline':
      return { kind: 'offline' };
    default:
      return { kind: 'failed' };
  }
}

/**
 * Maps a string result from the native plugin to the typed RestoreResult.
 */
function mapRestoreResult(value: string): RestoreResult {
  switch (value) {
    case 'found':
      return { kind: 'found' };
    case 'not-found':
      return { kind: 'not-found' };
    case 'offline':
      return { kind: 'offline' };
    default:
      return { kind: 'not-found' };
  }
}

/**
 * Creates a native billing adapter that speaks to the Android plugin.
 * On the web, every call rejects as unimplemented.
 */
export function createNativeAdapter(): BillingAdapter {
  return {
    async queryOwned(): Promise<boolean> {
      const answer = await Billing.queryOwned();
      return answer.owned;
    },
    async getPrice(): Promise<string | null> {
      const answer = await Billing.getPrice();
      return answer.price;
    },
    async purchase(): Promise<PurchaseResult> {
      const answer = await Billing.purchase();
      return mapPurchaseResult(answer.result);
    },
    async restore(): Promise<RestoreResult> {
      const answer = await Billing.restore();
      return mapRestoreResult(answer.result);
    },
  };
}
