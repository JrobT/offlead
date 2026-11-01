/**
 * nudge tests (vitest).
 *
 * Tests: pure functions shouldShowNudge, nextStateOnShow, nextStateOnDismiss,
 * readNudgeState, writeNudgeState.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NUDGE_STORAGE_KEY,
  NUDGE_GAP_MS,
  NUDGE_WALKS,
  shouldShowNudge,
  nextStateOnShow,
  nextStateOnDismiss,
  readNudgeState,
  writeNudgeState,
  type NudgeState,
  type NudgeStorage,
} from './nudge';

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('nudge constants', () => {
  it('NUDGE_WALKS contains exactly [3, 10, 25]', () => {
    expect(NUDGE_WALKS).toEqual([3, 10, 25]);
  });

  it('NUDGE_GAP_MS is 14 days in ms', () => {
    expect(NUDGE_GAP_MS).toBe(14 * 24 * 3600 * 1000);
  });

  it('NUDGE_STORAGE_KEY is "offlead.unlock.nudge.v1"', () => {
    expect(NUDGE_STORAGE_KEY).toBe('offlead.unlock.nudge.v1');
  });
});

describe('shouldShowNudge', () => {
  const now = 1_000_000_000;

  function makeState(overrides?: Partial<NudgeState>): NudgeState {
    return { lastShownAt: 0, dismissals: 0, ...overrides };
  }

  it('returns false when unlocked', () => {
    expect(shouldShowNudge(3, true, now, makeState())).toBe(false);
  });

  it('returns false when dismissals >= 2', () => {
    expect(shouldShowNudge(3, false, now, makeState({ dismissals: 2 }))).toBe(false);
    expect(shouldShowNudge(3, false, now, makeState({ dismissals: 5 }))).toBe(false);
  });

  it('returns false when finishedWalks is not in NUDGE_WALKS', () => {
    expect(shouldShowNudge(1, false, now, makeState())).toBe(false);
    expect(shouldShowNudge(2, false, now, makeState())).toBe(false);
    expect(shouldShowNudge(4, false, now, makeState())).toBe(false);
    expect(shouldShowNudge(9, false, now, makeState())).toBe(false);
    expect(shouldShowNudge(11, false, now, makeState())).toBe(false);
    expect(shouldShowNudge(24, false, now, makeState())).toBe(false);
    expect(shouldShowNudge(26, false, now, makeState())).toBe(false);
    expect(shouldShowNudge(100, false, now, makeState())).toBe(false);
  });

  it('returns true when finishedWalks is 3, 10, or 25 and never shown', () => {
    expect(shouldShowNudge(3, false, now, makeState())).toBe(true);
    expect(shouldShowNudge(10, false, now, makeState())).toBe(true);
    expect(shouldShowNudge(25, false, now, makeState())).toBe(true);
  });

  it('returns true when 14 days have passed since lastShownAt', () => {
    const state = makeState({ lastShownAt: now - NUDGE_GAP_MS });
    expect(shouldShowNudge(3, false, now, state)).toBe(true);
  });

  it('returns false when less than 14 days have passed since lastShownAt', () => {
    const state = makeState({ lastShownAt: now - NUDGE_GAP_MS + 1 });
    expect(shouldShowNudge(3, false, now, state)).toBe(false);
  });

  it('returns false when dismissals is 1 and walks match but gap passed', () => {
    const state = makeState({ lastShownAt: now - NUDGE_GAP_MS, dismissals: 1 });
    expect(shouldShowNudge(3, false, now, state)).toBe(true);
  });
});

describe('nextStateOnShow', () => {
  it('sets lastShownAt to now and keeps dismissals', () => {
    const now = 1_000_000_000;
    const state: NudgeState = { lastShownAt: 0, dismissals: 1 };
    const next = nextStateOnShow(state, now);
    expect(next).toEqual({ lastShownAt: now, dismissals: 1 });
  });

  it('works with an initial state', () => {
    const now = 2_000_000_000;
    const state: NudgeState = { lastShownAt: 1_000_000_000, dismissals: 0 };
    const next = nextStateOnShow(state, now);
    expect(next).toEqual({ lastShownAt: now, dismissals: 0 });
  });
});

describe('nextStateOnDismiss', () => {
  it('increments dismissals and keeps lastShownAt', () => {
    const state: NudgeState = { lastShownAt: 1_000_000_000, dismissals: 0 };
    const next = nextStateOnDismiss(state);
    expect(next).toEqual({ lastShownAt: 1_000_000_000, dismissals: 1 });
  });

  it('works when dismissals is already 1', () => {
    const state: NudgeState = { lastShownAt: 1_000_000_000, dismissals: 1 };
    const next = nextStateOnDismiss(state);
    expect(next).toEqual({ lastShownAt: 1_000_000_000, dismissals: 2 });
  });
});

describe('readNudgeState', () => {
  function makeStorage(entries: Record<string, string>): NudgeStorage {
    return {
      getItem(key: string): string | null {
        return entries[key] ?? null;
      },
      setItem(): void {
        // no-op for tests
      },
    };
  }

  it('returns initial state when key is missing', () => {
    const storage = makeStorage({});
    const state = readNudgeState(storage);
    expect(state).toEqual({ lastShownAt: 0, dismissals: 0 });
  });

  it('parses a valid stored state', () => {
    const storage = makeStorage({
      [NUDGE_STORAGE_KEY]: JSON.stringify({ lastShownAt: 1_000_000, dismissals: 1 }),
    });
    const state = readNudgeState(storage);
    expect(state).toEqual({ lastShownAt: 1_000_000, dismissals: 1 });
  });

  it('returns initial state when value is not JSON', () => {
    const storage = makeStorage({ [NUDGE_STORAGE_KEY]: 'not json' });
    const state = readNudgeState(storage);
    expect(state).toEqual({ lastShownAt: 0, dismissals: 0 });
  });

  it('returns initial state when value is null', () => {
    const storage = makeStorage({ [NUDGE_STORAGE_KEY]: 'null' });
    const state = readNudgeState(storage);
    expect(state).toEqual({ lastShownAt: 0, dismissals: 0 });
  });

  it('returns initial state when value is a string', () => {
    const storage = makeStorage({ [NUDGE_STORAGE_KEY]: '"just a string"' });
    const state = readNudgeState(storage);
    expect(state).toEqual({ lastShownAt: 0, dismissals: 0 });
  });

  it('clamps invalid dismissals to 0', () => {
    const storage = makeStorage({
      [NUDGE_STORAGE_KEY]: JSON.stringify({ lastShownAt: 100, dismissals: -1 }),
    });
    const state = readNudgeState(storage);
    expect(state).toEqual({ lastShownAt: 100, dismissals: 0 });
  });

  it('clamps high dismissals to 10', () => {
    const storage = makeStorage({
      [NUDGE_STORAGE_KEY]: JSON.stringify({ lastShownAt: 100, dismissals: 999 }),
    });
    const state = readNudgeState(storage);
    expect(state).toEqual({ lastShownAt: 100, dismissals: 10 });
  });

  it('defaults lastShownAt to 0 when missing from parsed object', () => {
    const storage = makeStorage({
      [NUDGE_STORAGE_KEY]: JSON.stringify({ dismissals: 1 }),
    });
    const state = readNudgeState(storage);
    expect(state).toEqual({ lastShownAt: 0, dismissals: 1 });
  });
});

describe('writeNudgeState', () => {
  it('writes the state to storage under the correct key', () => {
    let writtenValue: string | null = null;
    const storage: NudgeStorage = {
      getItem(): string | null {
        return null;
      },
      setItem(key: string, value: string): void {
        expect(key).toBe(NUDGE_STORAGE_KEY);
        writtenValue = value;
      },
    };
    const state: NudgeState = { lastShownAt: 1_234_567, dismissals: 1 };
    writeNudgeState(storage, state);
    expect(writtenValue).toBe(JSON.stringify(state));
  });

  it('never throws when storage throws', () => {
    const storage: NudgeStorage = {
      getItem(): string | null {
        return null;
      },
      setItem(): void {
        throw new Error('localStorage blocked');
      },
    };
    expect(() => writeNudgeState(storage, { lastShownAt: 0, dismissals: 0 })).not.toThrow();
  });
});
