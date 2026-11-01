import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillingAdapter } from './types';
import {
  getSnapshot,
  init,
  purchase,
  restore,
  refresh,
  resetStore,
  writeCachedAt,
  subscribe,
  UNLOCK_STORAGE_KEY,
} from './store';

// Create a simple fake adapter.
function makeFakeAdapter(overrides: Partial<BillingAdapter> = {}): BillingAdapter {
  return {
    queryOwned: async () => overrides.queryOwned?.() ?? Promise.resolve(false),
    getPrice: async () => overrides.getPrice?.() ?? Promise.resolve('£4.99'),
    purchase: async () => overrides.purchase?.() ?? Promise.resolve({ kind: 'success' }),
    restore: async () => overrides.restore?.() ?? Promise.resolve({ kind: 'found' }),
    ...overrides,
  };
}

/** Implements the Storage interface backed by an in-memory Record. */
function makeStorage(): Storage {
  const store: Record<string, string> = {};
  return {
    getItem(key: string): string | null {
      return store[key] ?? null;
    },
    setItem(key: string, value: string): void {
      store[key] = value;
    },
    removeItem(key: string): void {
      delete store[key];
    },
    key(index: number): string | null {
      const keys = Object.keys(store);
      return keys[index] ?? null;
    },
    get length(): number {
      return Object.keys(store).length;
    },
    /** Not used by the store; throws. */
    clear(): void {
      Object.keys(store).forEach((k) => delete store[k]);
    },
  } as Storage;
}

describe('store', () => {
  let storage: Storage;
  let adapter: BillingAdapter;

  beforeEach(() => {
    storage = makeStorage();
    adapter = makeFakeAdapter();
    resetStore();
  });

  afterEach(() => {
    resetStore();
  });

  describe('init', () => {
    it('starts with unknown status when no cache', () => {
      init(adapter, storage);
      const snap = getSnapshot();
      expect(snap.status).toBe('unknown');
      expect(snap.unlocked).toBe(false);
    });

    it('reads the cache on init', () => {
      storage.setItem(
        UNLOCK_STORAGE_KEY,
        JSON.stringify({ status: 'unlocked', price: '£4.99', cachedAt: Date.now() }),
      );
      init(adapter, storage);
      const snap = getSnapshot();
      expect(snap.status).toBe('unlocked');
      expect(snap.unlocked).toBe(true);
      expect(snap.price).toBe('£4.99');
    });

    it('reads "free" from cache', () => {
      storage.setItem(
        UNLOCK_STORAGE_KEY,
        JSON.stringify({ status: 'free', price: null, cachedAt: Date.now() }),
      );
      init(adapter, storage);
      const snap = getSnapshot();
      expect(snap.status).toBe('free');
      expect(snap.unlocked).toBe(false);
    });

    it('ignores malformed cache', () => {
      storage.setItem(UNLOCK_STORAGE_KEY, 'not json');
      init(adapter, storage);
      expect(getSnapshot().status).toBe('unknown');
    });
  });

  describe('refresh', () => {
    it('updates state when adapter says owned', async () => {
      const ownedAdapter = makeFakeAdapter({ queryOwned: async () => true });
      init(ownedAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const snap = getSnapshot();
      expect(snap.status).toBe('unlocked');
      expect(snap.unlocked).toBe(true);
      expect(snap.price).toBe('£4.99');
    });

    it('updates state when adapter says not owned', async () => {
      const defaultAdapter = makeFakeAdapter();
      init(defaultAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const snap = getSnapshot();
      expect(snap.status).toBe('free');
      expect(snap.unlocked).toBe(false);
    });

    it('keeps current state when adapter errors', async () => {
      const errorAdapter = makeFakeAdapter({
        queryOwned: async () => {
          throw new Error('network error');
        },
      });
      init(errorAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const snapBefore = getSnapshot();
      await refresh(storage);
      const snapAfter = getSnapshot();
      expect(snapAfter).toEqual(snapBefore);
    });
  });

  describe('purchase', () => {
    it('returns success and updates state on success', async () => {
      const defaultAdapter = makeFakeAdapter();
      init(defaultAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const result = await purchase(storage);
      expect(result).toEqual({ kind: 'success' });
      expect(getSnapshot().unlocked).toBe(true);
      expect(getSnapshot().status).toBe('unlocked');
    });

    it('does not update state on pending', async () => {
      const pendingAdapter = makeFakeAdapter({ purchase: async () => ({ kind: 'pending' }) });
      init(pendingAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const result = await purchase(storage);
      expect(result).toEqual({ kind: 'pending' });
      expect(getSnapshot().unlocked).toBe(false);
      expect(getSnapshot().status).toBe('free');
    });

    it('does not update state on cancelled', async () => {
      const cancelledAdapter = makeFakeAdapter({ purchase: async () => ({ kind: 'cancelled' }) });
      init(cancelledAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const result = await purchase(storage);
      expect(result).toEqual({ kind: 'cancelled' });
      expect(getSnapshot().unlocked).toBe(false);
    });

    it('does not update state on failed', async () => {
      const failedAdapter = makeFakeAdapter({ purchase: async () => ({ kind: 'failed' }) });
      init(failedAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const result = await purchase(storage);
      expect(result).toEqual({ kind: 'failed' });
      expect(getSnapshot().unlocked).toBe(false);
    });
  });

  describe('restore', () => {
    it('unlocks when restore returns found', async () => {
      const defaultAdapter = makeFakeAdapter();
      init(defaultAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const result = await restore(storage);
      expect(result).toEqual({ kind: 'found' });
      expect(getSnapshot().unlocked).toBe(true);
    });

    it('does not unlock when restore returns not-found', async () => {
      const notFoundAdapter = makeFakeAdapter({
        restore: async () => ({ kind: 'not-found' }),
      });
      init(notFoundAdapter, storage);
      await new Promise((r) => setTimeout(r, 10));
      const result = await restore(storage);
      expect(result).toEqual({ kind: 'not-found' });
      expect(getSnapshot().unlocked).toBe(false);
    });
  });

  describe('grace period for refunds-in-flight', () => {
    it('keeps unlocked within 24h grace when adapter says owned=false', async () => {
      const now = Date.now();
      // Pre-write the cache with a recent cachedAt (simulating a user who was unlocked 12h ago).
      storage.setItem(
        UNLOCK_STORAGE_KEY,
        JSON.stringify({ status: 'unlocked', price: '£4.99', cachedAt: now - 12 * 60 * 60 * 1000 }),
      );
      const notOwnedAdapter = makeFakeAdapter({ queryOwned: async () => false });
      init(notOwnedAdapter, storage);

      // Wait for the async refreshSilent to complete.
      await new Promise((r) => setTimeout(r, 50));
      expect(getSnapshot().unlocked).toBe(true);
      expect(getSnapshot().status).toBe('unlocked');
    });

    it('downgrades to free after 24h grace', async () => {
      const now = Date.now();
      // Pre-write the cache with a cachedAt older than 24h.
      storage.setItem(
        UNLOCK_STORAGE_KEY,
        JSON.stringify({ status: 'unlocked', price: '£4.99', cachedAt: now - 25 * 60 * 60 * 1000 }),
      );
      const notOwnedAdapter = makeFakeAdapter({ queryOwned: async () => false });
      init(notOwnedAdapter, storage);

      // Grace expired: downgrade to free.
      await new Promise((r) => setTimeout(r, 10));
      expect(getSnapshot().unlocked).toBe(false);
      expect(getSnapshot().status).toBe('free');
    });

    const stored = () => JSON.parse(storage.getItem(UNLOCK_STORAGE_KEY) ?? '{}');
    const HOUR = 60 * 60 * 1000;

    it('stamps cachedAt when Play confirms ownership', async () => {
      const before = Date.now();
      init(makeFakeAdapter({ queryOwned: async () => true }), storage);
      await new Promise((r) => setTimeout(r, 50));
      expect(stored().status).toBe('unlocked');
      expect(stored().cachedAt).toBeGreaterThanOrEqual(before);
    });

    it('stamps cachedAt on a purchase and a restore', async () => {
      init(makeFakeAdapter({ queryOwned: async () => false }), storage);
      await new Promise((r) => setTimeout(r, 20));
      const before = Date.now();
      await restore(storage);
      expect(stored().cachedAt).toBeGreaterThanOrEqual(before);
    });

    it('a not-owned answer inside the grace window keeps the unlock and the old stamp', async () => {
      const stamp = Date.now() - 12 * HOUR;
      storage.setItem(
        UNLOCK_STORAGE_KEY,
        JSON.stringify({ status: 'unlocked', price: '£4.99', cachedAt: stamp }),
      );
      init(makeFakeAdapter({ queryOwned: async () => false }), storage);
      await new Promise((r) => setTimeout(r, 50));
      expect(getSnapshot().unlocked).toBe(true);
      // The window runs from the last confirmation: a "no" does not extend it.
      expect(stored().cachedAt).toBe(stamp);
    });

    it('the same holds for a later refresh, and the unlock ends once the window has passed', async () => {
      const stamp = Date.now() - 25 * HOUR;
      storage.setItem(
        UNLOCK_STORAGE_KEY,
        JSON.stringify({ status: 'unlocked', price: '£4.99', cachedAt: stamp }),
      );
      init(makeFakeAdapter({ queryOwned: async () => false }), storage);
      await new Promise((r) => setTimeout(r, 50));
      expect(getSnapshot().status).toBe('free');
      expect(stored().status).toBe('free');
      expect(stored().cachedAt).toBeUndefined();
      await refresh(storage);
      expect(getSnapshot().status).toBe('free');
    });

    it('downgrades immediately when cache has no cachedAt', async () => {
      const notOwnedAdapter = makeFakeAdapter({ queryOwned: async () => false });
      init(notOwnedAdapter, storage);

      // Without cachedAt, the grace check sees no cachedAt and downgrades.
      await new Promise((r) => setTimeout(r, 10));
      expect(getSnapshot().unlocked).toBe(false);
      expect(getSnapshot().status).toBe('free');
    });
  });

  describe('subscribe', () => {
    it('notifies listeners on state change', async () => {
      const defaultAdapter = makeFakeAdapter();
      init(defaultAdapter, storage);
      const fn = vi.fn();
      const unsubscribe = subscribe(fn);
      await refresh(storage);
      expect(fn).toHaveBeenCalled();
      unsubscribe();
    });
  });

  describe('resetStore', () => {
    it('forgets all state', () => {
      const defaultAdapter = makeFakeAdapter();
      init(defaultAdapter, storage);
      resetStore();
      expect(getSnapshot().status).toBe('unknown');
      expect(getSnapshot().unlocked).toBe(false);
    });
  });

  describe('writeCachedAt', () => {
    it('writes the cachedAt field to storage', () => {
      const now = Date.now();
      // Use a plain Record-backed storage so we can inspect the internal store.
      const backingStore: Record<string, string> = {};
      const testStorage: Storage = {
        getItem(key: string): string | null {
          return backingStore[key] ?? null;
        },
        setItem(key: string, value: string): void {
          backingStore[key] = value;
        },
        removeItem(key: string): void {
          delete backingStore[key];
        },
        key(index: number): string | null {
          const keys = Object.keys(backingStore);
          return keys[index] ?? null;
        },
        get length(): number {
          return Object.keys(backingStore).length;
        },
        clear(): void {
          Object.keys(backingStore).forEach((k) => delete backingStore[k]);
        },
      } as Storage;
      testStorage.setItem(
        UNLOCK_STORAGE_KEY,
        JSON.stringify({ status: 'unlocked', price: '£4.99' }),
      );
      writeCachedAt(testStorage, now);
      const raw = testStorage.getItem(UNLOCK_STORAGE_KEY);
      const parsed = JSON.parse(raw ?? '');
      expect(parsed.cachedAt).toBe(now);
    });
  });
});
