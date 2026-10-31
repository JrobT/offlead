import { describe, expect, it } from 'vitest';
import { createFakeAdapter } from './fakeAdapter';
import type { PurchaseResult, RestoreResult } from './types';

describe('createFakeAdapter', () => {
  it('defaults to owned=false and price="£4.99"', async () => {
    const adapter = createFakeAdapter();
    expect(await adapter.queryOwned()).toBe(false);
    expect(await adapter.getPrice()).toBe('£4.99');
  });

  it('respects the owned option', async () => {
    const adapter = createFakeAdapter({ owned: true });
    expect(await adapter.queryOwned()).toBe(true);
  });

  it('respects the price option', async () => {
    const adapter = createFakeAdapter({ price: '€5.99' });
    expect(await adapter.getPrice()).toBe('€5.99');
  });

  it('respects null price', async () => {
    const adapter = createFakeAdapter({ price: null });
    expect(await adapter.getPrice()).toBeNull();
  });

  it('returns the nextResult from purchase and resets it', async () => {
    const adapter = createFakeAdapter({ nextResult: { kind: 'pending' } });
    expect(await adapter.purchase()).toEqual({ kind: 'pending' });
    // Next call should return the default.
    expect(await adapter.purchase()).toEqual({ kind: 'success' });
  });

  it('returns the nextRestore from restore and resets it', async () => {
    const adapter = createFakeAdapter({ nextRestore: { kind: 'not-found' } });
    expect(await adapter.restore()).toEqual({ kind: 'not-found' });
    // Next call should return the default.
    expect(await adapter.restore()).toEqual({ kind: 'found' });
  });

  it('returns all PurchaseResult kinds', async () => {
    const kinds: PurchaseResult['kind'][] = [
      'success',
      'pending',
      'cancelled',
      'failed',
      'offline',
    ];
    for (const kind of kinds) {
      const adapter = createFakeAdapter({ nextResult: { kind } });
      expect(await adapter.purchase()).toEqual({ kind });
    }
  });

  it('returns all RestoreResult kinds', async () => {
    const kinds: RestoreResult['kind'][] = ['found', 'not-found', 'offline'];
    for (const kind of kinds) {
      const adapter = createFakeAdapter({ nextRestore: { kind } });
      expect(await adapter.restore()).toEqual({ kind });
    }
  });
});
