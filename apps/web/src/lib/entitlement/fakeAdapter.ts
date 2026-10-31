// In-memory fake billing adapter (SPEC decision 75).
//
// For dev, tests and e2e. The adapter holds its state in memory so a page
// reload resets it; set the values again after the reload.
import type { BillingAdapter, PurchaseResult, RestoreResult } from './types';

export interface FakeAdapterOptions {
  owned?: boolean;
  /** Localised price, or null when Play cannot answer. */
  price?: string | null;
  /** What the next `purchase()` call returns (defaults to `{ kind: 'success' }`). */
  nextResult?: PurchaseResult;
  /** What the next `restore()` call returns (defaults to `{ kind: 'found' }`). */
  nextRestore?: RestoreResult;
}

const DEFAULT_NEXT_RESULT: PurchaseResult = { kind: 'success' };
const DEFAULT_NEXT_RESTORE: RestoreResult = { kind: 'found' };

/** Creates an in-memory fake adapter for dev, tests and e2e. */
export function createFakeAdapter(options: FakeAdapterOptions = {}): BillingAdapter {
  const state: {
    owned: boolean;
    price: string | null;
    nextResult: PurchaseResult;
    nextRestore: RestoreResult;
  } = {
    owned: options.owned ?? false,
    price: 'price' in options ? (options.price !== undefined ? options.price : '£4.99') : '£4.99',
    nextResult: options.nextResult ?? DEFAULT_NEXT_RESULT,
    nextRestore: options.nextRestore ?? DEFAULT_NEXT_RESTORE,
  };

  return {
    async queryOwned(): Promise<boolean> {
      return state.owned;
    },
    async getPrice(): Promise<string | null> {
      return state.price;
    },
    async purchase(): Promise<PurchaseResult> {
      const result = state.nextResult;
      state.nextResult = DEFAULT_NEXT_RESULT;
      return result;
    },
    async restore(): Promise<RestoreResult> {
      const result = state.nextRestore;
      state.nextRestore = DEFAULT_NEXT_RESTORE;
      return result;
    },
  };
}
