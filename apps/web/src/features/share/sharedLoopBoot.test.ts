import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LONDON_QUERY, makeLoops } from '../loops/fixtures';
import { encodeLoopPayload } from './loopLink';
import { readArrival } from './SharedLoopScreen';
import {
  LOOP_FRAGMENT_PREFIX,
  takeBootPayload,
  takeLoopPayloadFromAddress,
} from './sharedLoopBoot';

const [loop] = makeLoops(LONDON_QUERY);
const payload = encodeLoopPayload(loop!);

function openAt(url: string, state: unknown = null) {
  window.history.replaceState(state, '', url);
}

/** What the screen makes of a payload the boot took from the address. */
const arrive = (taken: string | null) => readArrival({ loopPayload: taken });

describe('opening a loop link', () => {
  beforeEach(() => openAt('/'));
  afterEach(() => openAt('/'));

  it('takes the payload out of the address, keeping path, query and state; the screen reads the loop', () => {
    openAt(`/walk?x=1${LOOP_FRAGMENT_PREFIX}${payload}`, { keep: 'me' });
    const taken = takeLoopPayloadFromAddress();
    expect(taken).toBe(payload);
    expect(arrive(taken)?.loop?.name).toBe(loop?.autoName);
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(payload);
    expect(window.location.pathname + window.location.search).toBe('/walk?x=1');
    expect(window.history.state).toEqual({ keep: 'me' });
  });

  it('does not add a history entry', () => {
    const before = window.history.length;
    openAt(`/${LOOP_FRAGMENT_PREFIX}${payload}`);
    takeLoopPayloadFromAddress();
    expect(window.history.length).toBe(before);
  });

  it('takes a bad link out of the address too, and the screen says why it did not open', () => {
    openAt(`/${LOOP_FRAGMENT_PREFIX}${'A'.repeat(5000)}`);
    expect(arrive(takeLoopPayloadFromAddress())).toEqual({ problem: 'too-big' });
    expect(window.location.hash).toBe('');
    openAt(`/${LOOP_FRAGMENT_PREFIX}nonsense!`);
    expect(arrive(takeLoopPayloadFromAddress())).toEqual({ problem: 'unreadable' });
    expect(window.location.hash).toBe('');
  });

  it('leaves any other fragment alone', () => {
    openAt('/#section');
    expect(takeLoopPayloadFromAddress()).toBeNull();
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
      arrive(takeLoopPayloadFromAddress());
    } finally {
      Object.assign(console, original);
    }
    expect(seen).toEqual([]);
  });

  it('a visit with no link reaches the screen as nothing', () => {
    expect(readArrival(null)).toBeNull();
    expect(readArrival({ loopPayload: 3 })).toBeNull();
  });

  it('hands over the page-load payload only once', () => {
    expect(takeBootPayload()).toBeNull();
  });
});
