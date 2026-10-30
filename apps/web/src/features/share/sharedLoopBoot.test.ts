import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LONDON_QUERY, makeLoops } from '../loops/fixtures';
import { LOOP_FRAGMENT_PREFIX, encodeLoopPayload } from './loopLink';
import { takeBootArrival, takeSharedLoopFromAddress } from './sharedLoopBoot';

const [loop] = makeLoops(LONDON_QUERY);
const payload = encodeLoopPayload(loop!);

function openAt(url: string, state: unknown = null) {
  window.history.replaceState(state, '', url);
}

describe('opening a loop link', () => {
  beforeEach(() => openAt('/'));
  afterEach(() => openAt('/'));

  it('reads the loop and takes the fragment out of the address, keeping path, query and state', () => {
    openAt(`/walk?x=1${LOOP_FRAGMENT_PREFIX}${payload}`, { keep: 'me' });
    const arrival = takeSharedLoopFromAddress();
    expect(arrival?.loop?.name).toBe(loop?.autoName);
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(payload);
    expect(window.location.pathname + window.location.search).toBe('/walk?x=1');
    expect(window.history.state).toEqual({ keep: 'me' });
  });

  it('does not add a history entry', () => {
    const before = window.history.length;
    openAt(`/${LOOP_FRAGMENT_PREFIX}${payload}`);
    takeSharedLoopFromAddress();
    expect(window.history.length).toBe(before);
  });

  it('takes a bad link out of the address too, and says why it did not open', () => {
    openAt(`/${LOOP_FRAGMENT_PREFIX}${'A'.repeat(5000)}`);
    expect(takeSharedLoopFromAddress()).toEqual({ problem: 'too-big' });
    expect(window.location.hash).toBe('');
    openAt(`/${LOOP_FRAGMENT_PREFIX}nonsense!`);
    expect(takeSharedLoopFromAddress()).toEqual({ problem: 'unreadable' });
    expect(window.location.hash).toBe('');
  });

  it('leaves any other fragment alone', () => {
    openAt('/#section');
    expect(takeSharedLoopFromAddress()).toBeNull();
    expect(window.location.hash).toBe('#section');
  });

  it('logs nothing, not even a decode failure', () => {
    const seen: unknown[][] = [];
    const original = { ...console };
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      console[level] = (...args: unknown[]) => void seen.push(args);
    }
    try {
      openAt(`/${LOOP_FRAGMENT_PREFIX}${payload.slice(0, 20)}`);
      takeSharedLoopFromAddress();
    } finally {
      Object.assign(console, original);
    }
    expect(seen).toEqual([]);
  });

  it('hands over the page-load arrival only once', () => {
    expect(takeBootArrival()).toBeNull();
  });
});
