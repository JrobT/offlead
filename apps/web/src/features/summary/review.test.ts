import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { native, requestReview } = vi.hoisted(() => ({
  native: vi.fn(() => true),
  requestReview: vi.fn(() => Promise.resolve()),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: native },
  registerPlugin: () => ({}),
}));
vi.mock('../../lib/platform/offleadNative', () => ({ OffleadNative: { requestReview } }));

import { SHORT_WALK_SEC } from '../../lib/db/favourites';
import { askForReview, countCompletedWalk, REVIEW_ASKED_KEY, REVIEW_WALKS_KEY } from './review';

const LONG = SHORT_WALK_SEC;
const SHORT = SHORT_WALK_SEC - 1;

const walk = (durationSec: number) => {
  countCompletedWalk(durationSec);
  return askForReview(durationSec);
};

beforeEach(() => {
  native.mockReturnValue(true);
  requestReview.mockClear();
});
afterEach(() => localStorage.clear());

describe('in-app review', () => {
  it('asks after the third completed walk, not before', () => {
    expect(walk(LONG)).toBe(false);
    expect(walk(LONG)).toBe(false);
    expect(walk(LONG)).toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });

  it('neither counts nor asks on a short walk', () => {
    walk(LONG);
    walk(LONG);
    expect(walk(SHORT)).toBe(false);
    expect(localStorage.getItem(REVIEW_WALKS_KEY)).toBe('2');
    expect(walk(LONG)).toBe(true);
  });

  it('asks only once', () => {
    for (let i = 0; i < 6; i++) walk(LONG);
    expect(requestReview).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(REVIEW_ASKED_KEY)).toBe('1');
  });

  it('does nothing on the web', () => {
    native.mockReturnValue(false);
    for (let i = 0; i < 4; i++) walk(LONG);
    expect(localStorage.getItem(REVIEW_WALKS_KEY)).toBeNull();
    expect(requestReview).not.toHaveBeenCalled();
  });

  it('keeps its keys under offlead. so "Delete all data" clears them', () => {
    expect(REVIEW_WALKS_KEY.startsWith('offlead.')).toBe(true);
    expect(REVIEW_ASKED_KEY.startsWith('offlead.')).toBe(true);
  });
});
