import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INTRO_PATH,
  INTRO_SEEN_KEY,
  introSeen,
  markIntroSeen,
  openIntroOnFirstVisit,
} from './intro';

afterEach(() => localStorage.clear());

/** A storage whose every call throws, as some blocked-storage browsers do. */
const broken = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('SecurityError');
  },
} as unknown as Storage;

describe('intro flag', () => {
  it('is unseen on a first visit and seen once marked', () => {
    expect(introSeen()).toBe(false);
    markIntroSeen();
    expect(localStorage.getItem(INTRO_SEEN_KEY)).toBe('1');
    expect(introSeen()).toBe(true);
  });

  it('starts with offlead. so "Delete all data" clears it', () => {
    expect(INTRO_SEEN_KEY.startsWith('offlead.')).toBe(true);
  });

  it('counts as seen where storage is blocked, so it never shows on every launch', () => {
    expect(introSeen(null)).toBe(true);
    expect(introSeen(broken)).toBe(true);
    expect(() => markIntroSeen(broken)).not.toThrow();
  });
});

describe('openIntroOnFirstVisit', () => {
  const history = () => ({ state: { idx: 0 }, replaceState: vi.fn() });

  it('sends a first visit to Walk to the intro before the router starts', () => {
    const h = history();
    openIntroOnFirstVisit({ pathname: '/' }, h);
    expect(h.replaceState).toHaveBeenCalledWith({ idx: 0 }, '', INTRO_PATH);
  });

  it('leaves a return visit and any other address alone', () => {
    const h = history();
    openIntroOnFirstVisit({ pathname: '/settings' }, h);
    markIntroSeen();
    openIntroOnFirstVisit({ pathname: '/' }, h);
    expect(h.replaceState).not.toHaveBeenCalled();
  });
});
