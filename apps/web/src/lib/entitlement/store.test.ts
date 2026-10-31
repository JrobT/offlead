import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillingAdapter, EntitlementState } from './types';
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

// Fake storage that stores key-value pairs in memory.
function makeFakeStorage(): Record<string, string> {
  return {};
}

function fakeStorageItem(storage: Record<string, string>, key: string): string | null {
  return storage[key] ?? null;
}

function makeStorage(): {
  storage: Record<string, string>;
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} {
  const store: Record<string, string> = {};
  return {
    storage: store,
    getItem: (key: string) => fakeStorageItem(store, key),
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
  };
}

describe('store', () => {
  let storage: ReturnType<typeof makeStorage>;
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
      storage.setItem(UNLOCK_STORAGE_KEY, JSON.stringify({ status: 'unlocked', price: '£4.99' }));
      writeCachedAt(storage, now);
      const raw = storage.storage[UNLOCK_STORAGE_KEY];
      const parsed = JSON.parse(raw);
      expect(parsed.cachedAt).toBe(now);
    });
  });
});
