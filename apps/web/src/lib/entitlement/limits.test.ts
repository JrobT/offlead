import { describe, expect, it } from 'vitest';
import { canShowWalks, withinFavouritesLimit, withinPlacesLimit, isLocked } from './limits';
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

describe('withinPlacesLimit', () => {
  it('returns true when unlocked regardless of count', () => {
    expect(withinPlacesLimit(100, true)).toBe(true);
    expect(withinPlacesLimit(0, true)).toBe(true);
  });

  it('allows up to the free limit when not unlocked', () => {
    expect(withinPlacesLimit(FREE_LIMITS.places, false)).toBe(true);
    expect(withinPlacesLimit(1, false)).toBe(true);
  });

  it('returns false when over the free limit', () => {
    expect(withinPlacesLimit(FREE_LIMITS.places + 1, false)).toBe(false);
    expect(withinPlacesLimit(100, false)).toBe(false);
  });
});

describe('withinFavouritesLimit', () => {
  it('returns true when unlocked regardless of count', () => {
    expect(withinFavouritesLimit(100, true)).toBe(true);
  });

  it('allows up to the free limit when not unlocked', () => {
    expect(withinFavouritesLimit(FREE_LIMITS.favourites, false)).toBe(true);
  });

  it('returns false when over the free limit', () => {
    expect(withinFavouritesLimit(FREE_LIMITS.favourites + 1, false)).toBe(false);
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
