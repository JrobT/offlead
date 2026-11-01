import { describe, expect, it } from 'vitest';
import { canShowWalks, canAddFavourite, canAddPlace, isLocked } from './limits';
import { FREE_LIMITS, LOCKED_FEATURES } from './types';

describe('canShowWalks', () => {
  it('returns the full list when unlocked', () => {
    expect(canShowWalks(20, true)).toBe(20);
    expect(canShowWalks(0, true)).toBe(0);
  });

  it('caps at the free limit when not unlocked', () => {
    expect(canShowWalks(20, false)).toBe(FREE_LIMITS.walks);
    expect(canShowWalks(3, false)).toBe(3);
    expect(canShowWalks(0, false)).toBe(0);
  });
});

describe.each([
  ['canAddPlace', canAddPlace, FREE_LIMITS.places],
  ['canAddFavourite', canAddFavourite, FREE_LIMITS.favourites],
])('%s', (_name, canAdd, limit) => {
  it('always allows when unlocked', () => {
    expect(canAdd(0, true)).toBe(true);
    expect(canAdd(100, true)).toBe(true);
  });

  it('allows adding up to the free limit', () => {
    expect(canAdd(0, false)).toBe(true);
    expect(canAdd(limit - 1, false)).toBe(true);
  });

  it('locks the one after the free limit (3 free, the 4th is locked)', () => {
    expect(canAdd(limit, false)).toBe(false);
    expect(canAdd(limit + 5, false)).toBe(false);
  });
});

describe('isLocked', () => {
  it('returns false when unlocked, for any locked feature', () => {
    for (const feature of LOCKED_FEATURES) {
      expect(isLocked(feature, true)).toBe(false);
    }
  });

  it('returns true for locked features when not unlocked', () => {
    for (const feature of LOCKED_FEATURES) {
      expect(isLocked(feature, false)).toBe(true);
    }
  });
});
