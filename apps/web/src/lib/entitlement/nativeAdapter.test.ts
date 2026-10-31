import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNativeAdapter } from './nativeAdapter';

// Use vi.hoisted to create the mock plugin outside of the mock function scope,
// so it's accessible when the nativeAdapter module is evaluated.
const mockPlugin = vi.hoisted(() => {
  return {
    queryOwned: () => Promise.resolve({ owned: false }),
    getPrice: () => Promise.resolve({ price: '£4.99' as string | null }),
    purchase: () => Promise.resolve({ result: 'success' }),
    restore: () => Promise.resolve({ result: 'found' }),
  };
});

vi.mock('@capacitor/core', () => ({
  registerPlugin: vi.fn((name: string) => {
    if (name === 'Billing') {
      return mockPlugin;
    }
    return () => Promise.resolve({});
  }),
}));

describe('createNativeAdapter', () => {
  let billing: ReturnType<typeof createNativeAdapter> | null = null;

  beforeEach(() => {
    billing = null;
    mockPlugin.queryOwned = () => Promise.resolve({ owned: false });
    mockPlugin.getPrice = () => Promise.resolve({ price: '£4.99' as string | null });
    mockPlugin.purchase = () => Promise.resolve({ result: 'success' });
    mockPlugin.restore = () => Promise.resolve({ result: 'found' });
  });

  afterEach(() => {
    billing = null;
  });

  it('maps queryOwned correctly', async () => {
    mockPlugin.queryOwned = () => Promise.resolve({ owned: true });
    billing = createNativeAdapter();
    expect(await billing!.queryOwned()).toBe(true);
  });

  it('maps getPrice correctly', async () => {
    billing = createNativeAdapter();
    expect(await billing!.getPrice()).toBe('£4.99');
  });

  it('maps getPrice to null correctly', async () => {
    mockPlugin.getPrice = () => Promise.resolve({ price: null });
    billing = createNativeAdapter();
    expect(await billing!.getPrice()).toBeNull();
  });

  it('maps all PurchaseResult strings', async () => {
    const mapping: Record<string, { kind: string }> = {
      success: { kind: 'success' },
      pending: { kind: 'pending' },
      cancelled: { kind: 'cancelled' },
      failed: { kind: 'failed' },
      offline: { kind: 'offline' },
    };
    billing = createNativeAdapter();
    for (const [input, expected] of Object.entries(mapping)) {
      mockPlugin.purchase = () => Promise.resolve({ result: input });
      expect(await billing!.purchase()).toEqual(expected);
    }
  });

  it('maps all RestoreResult strings', async () => {
    const mapping: Record<string, { kind: string }> = {
      found: { kind: 'found' },
      'not-found': { kind: 'not-found' },
      offline: { kind: 'offline' },
    };
    billing = createNativeAdapter();
    for (const [input, expected] of Object.entries(mapping)) {
      mockPlugin.restore = () => Promise.resolve({ result: input });
      expect(await billing!.restore()).toEqual(expected);
    }
  });

  it('maps unknown strings to their defaults', async () => {
    mockPlugin.purchase = () => Promise.resolve({ result: 'unknown-status' });
    billing = createNativeAdapter();
    expect(await billing!.purchase()).toEqual({ kind: 'failed' });

    mockPlugin.restore = () => Promise.resolve({ result: 'unknown-status' });
    expect(await billing!.restore()).toEqual({ kind: 'not-found' });
  });
});
