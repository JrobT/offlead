/**
 * paywallStore tests (vitest + testing-library, jsdom).
 *
 * Tests the external store: openPaywall, closePaywall, usePaywall via
 * useSyncExternalStore.
 */

import { cleanup, renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePaywall, openPaywall, usePaywall, type LockedFeature } from './paywallStore';

beforeEach(() => {
  // Reset the store between tests.
  closePaywall();
});

afterEach(() => {
  cleanup();
  closePaywall();
});

describe('paywallStore', () => {
  it('starts closed with no feature', () => {
    const { result } = renderHook(() => usePaywall());
    expect(result.current.open).toBe(false);
    expect(result.current.feature).toBeNull();
  });

  it('openPaywall(feature) opens the paywall and records the feature', () => {
    const { result } = renderHook(() => usePaywall());
    act(() => {
      openPaywall('history');
    });
    expect(result.current.open).toBe(true);
    expect(result.current.feature).toBe('history');
  });

  it('openPaywall records different features', () => {
    const { result } = renderHook(() => usePaywall());
    const features: LockedFeature[] = [
      'offlead-badges',
      'loop-options',
      'share-layouts',
      'history',
      'stats',
      'places',
      'gpx',
      'loop-link',
    ];
    for (const feature of features) {
      act(() => {
        openPaywall(feature);
      });
      expect(result.current.open).toBe(true);
      expect(result.current.feature).toBe(feature);
    }
  });

  it('closePaywall closes the paywall and clears the feature', () => {
    const { result } = renderHook(() => usePaywall());
    act(() => {
      openPaywall('stats');
    });
    expect(result.current.open).toBe(true);
    act(() => {
      closePaywall();
    });
    expect(result.current.open).toBe(false);
    expect(result.current.feature).toBeNull();
  });

  it('multiple open/close cycles work', () => {
    const { result } = renderHook(() => usePaywall());
    // Open, close, open again with a different feature.
    act(() => {
      openPaywall('gpx');
    });
    expect(result.current.open).toBe(true);
    expect(result.current.feature).toBe('gpx');

    act(() => {
      closePaywall();
    });
    expect(result.current.open).toBe(false);

    act(() => {
      openPaywall('places');
    });
    expect(result.current.open).toBe(true);
    expect(result.current.feature).toBe('places');

    act(() => {
      closePaywall();
    });
    expect(result.current.open).toBe(false);
    expect(result.current.feature).toBeNull();
  });

  it('multiple subscribers all see state changes', () => {
    const listener1 = vi.fn();
    const listener2 = vi.fn();

    const { result: r1 } = renderHook(() => usePaywall());
    const { result: r2 } = renderHook(() => usePaywall());

    act(() => {
      openPaywall('history');
    });

    expect(r1.current.open).toBe(true);
    expect(r1.current.feature).toBe('history');
    expect(r2.current.open).toBe(true);
    expect(r2.current.feature).toBe('history');

    act(() => {
      closePaywall();
    });

    expect(r1.current.open).toBe(false);
    expect(r1.current.feature).toBeNull();
    expect(r2.current.open).toBe(false);
    expect(r2.current.feature).toBeNull();
  });

  it('the store is synchronous: getSnapshot returns the current state', () => {
    const { result } = renderHook(() => usePaywall());
    expect(result.current.open).toBe(false);

    act(() => {
      openPaywall('offlead-badges');
    });

    // The state should be updated synchronously (useSyncExternalStore guarantee).
    expect(result.current.open).toBe(true);
    expect(result.current.feature).toBe('offlead-badges');
  });
});
