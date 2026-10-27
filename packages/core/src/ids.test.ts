import { describe, expect, it } from 'vitest';
import { createUuidV7, isUuidV7, uuidv7, uuidv7Time } from './ids';
import { seeded } from './syntheticWalk';

function rng(seed: number) {
  const r = seeded(seed);
  return (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(r() * 256);
  };
}

describe('UUIDv7', () => {
  const T = Date.UTC(2026, 9, 27, 7, 0, 0);

  it('encodes the time, version and variant', () => {
    const id = createUuidV7({ now: () => T, random: rng(1) })();
    expect(isUuidV7(id)).toBe(true);
    expect(id[14]).toBe('7');
    expect('89ab').toContain(id[19]!);
    expect(uuidv7Time(id)).toBe(T);
  });

  it('is deterministic with an injected clock and random source', () => {
    const a = createUuidV7({ now: () => T, random: rng(5) });
    const b = createUuidV7({ now: () => T, random: rng(5) });
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('sorts by time as strings', () => {
    let t = T;
    const make = createUuidV7({ now: () => (t += 7), random: rng(2) });
    const ids = Array.from({ length: 200 }, () => make());
    expect([...ids].sort()).toEqual(ids);
  });

  it('stays strictly increasing within one millisecond and when the clock goes back', () => {
    let t = T;
    const make = createUuidV7({ now: () => t, random: rng(3) });
    const ids: string[] = [];
    for (let i = 0; i < 5000; i++) {
      if (i === 2500) t -= 60_000; // the clock steps back a minute
      ids.push(make());
    }
    for (let i = 1; i < ids.length; i++) expect(ids[i]! > ids[i - 1]!).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    // Counter overflow moves the timestamp on by a millisecond at most a few times.
    expect(uuidv7Time(ids[ids.length - 1]!)! - T).toBeLessThan(10);
  });

  it('uses crypto by default', () => {
    const id = uuidv7();
    expect(isUuidV7(id)).toBe(true);
    expect(Math.abs(uuidv7Time(id)! - Date.now())).toBeLessThan(5000);
    expect(uuidv7()).not.toBe(id);
  });

  it('rejects non-v7 ids and a bad clock', () => {
    expect(isUuidV7('3f2b8c1e-9a4d-4e6f-8b2a-5c7d9e0f1a2b')).toBe(false);
    expect(uuidv7Time('not-a-uuid')).toBeUndefined();
    expect(() => createUuidV7({ now: () => Number.NaN, random: rng(1) })()).toThrow(RangeError);
  });
});
