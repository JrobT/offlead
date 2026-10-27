// UUIDv7 ids for walks (SPEC §11): time-ordered, so walks sort by creation
// time as strings and index well. RFC 9562 layout:
//
//   48 bits unix ms | 4 bits version (7) | 12 bits rand_a | 2 bits variant | 62 bits rand_b
//
// Ids from one generator are strictly increasing: within the same
// millisecond (or if the clock steps back) rand_a is used as a counter
// seeded with random bits (RFC 9562 §6.2, method 1); if it overflows the
// timestamp is advanced by 1 ms. The clock and the random source are
// injectable for tests. Pure, DOM-free and Node-free; the default random
// source is `crypto.getRandomValues`, present in WebViews and Node 18+.

export type RandomFill = (bytes: Uint8Array) => void;

export interface UuidV7Options {
  /** Epoch milliseconds. Default Date.now. */
  now?: () => number;
  /** Fills a byte array with random bytes. Default crypto.getRandomValues. */
  random?: RandomFill;
}

interface CryptoLike {
  getRandomValues(bytes: Uint8Array): Uint8Array;
}

function defaultRandom(): RandomFill {
  const c = (globalThis as unknown as { crypto?: CryptoLike }).crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('crypto.getRandomValues is not available; pass a random source');
  }
  return (bytes) => {
    c.getRandomValues(bytes);
  };
}

const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

function toUuid(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) s += '-';
    s += HEX[b[i]!];
  }
  return s;
}

/** Returns a function that makes strictly increasing UUIDv7 strings. */
export function createUuidV7(options: UuidV7Options = {}): () => string {
  const now = options.now ?? Date.now;
  const random = options.random ?? defaultRandom();
  let lastMs = -1;
  let counter = 0;
  const bytes = new Uint8Array(16);
  return () => {
    let ms = Math.floor(now());
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('clock returned an invalid time');
    random(bytes);
    if (ms <= lastMs) {
      // Same millisecond, or the clock went back: count up from the last id.
      ms = lastMs;
      counter++;
      if (counter > 0xfff) {
        ms++;
        counter = ((bytes[6]! & 0x07) << 8) | bytes[7]!;
      }
    } else {
      // Seed the counter with random bits, leaving the top bit clear so
      // there's room to count up.
      counter = ((bytes[6]! & 0x07) << 8) | bytes[7]!;
    }
    lastMs = ms;
    // 48-bit big-endian timestamp.
    let t = ms;
    for (let i = 5; i >= 0; i--) {
      bytes[i] = t % 256;
      t = Math.floor(t / 256);
    }
    bytes[6] = 0x70 | (counter >> 8);
    bytes[7] = counter & 0xff;
    bytes[8] = 0x80 | (bytes[8]! & 0x3f);
    return toUuid(bytes);
  };
}

let shared: (() => string) | undefined;

/** A new UUIDv7 from the shared default generator. */
export function uuidv7(): string {
  shared ??= createUuidV7();
  return shared();
}

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** True for a lower-case UUIDv7 string. */
export function isUuidV7(id: string): boolean {
  return UUID_V7.test(id);
}

/** The creation time (epoch ms) encoded in a UUIDv7, or undefined if it isn't one. */
export function uuidv7Time(id: string): number | undefined {
  if (!isUuidV7(id)) return undefined;
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
