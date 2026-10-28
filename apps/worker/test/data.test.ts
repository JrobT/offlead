import { beforeEach, describe, expect, it } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import type { Env } from '../src/env';
import { DATA_FILES, MAX_RANGE_BYTES, metaKey, parseRange } from '../src/data';
import { LIMITS, WRITES_PER_UNIT } from '../src/limits';
import { ORIGIN, fakeLimiter, rows, send, testEnv, useHarness } from './helpers';

const h = useHarness();

const FILE = 'pins-gb.pmtiles';
const IP = '203.0.113.77';
// 40 KiB of a known pattern: byte i is i % 251, so any slice can be checked.
const SIZE = 40 * 1024;
const content = (size = SIZE, salt = 0) =>
  Uint8Array.from({ length: size }, (_, i) => (i + salt) % 251);

/**
 * The local R2 bucket from wrangler.toml (Miniflare, never the real one),
 * wrapped so every call is recorded: the tests count R2 operations.
 */
function countingBucket(real: R2Bucket) {
  const calls: string[] = [];
  const bucket = new Proxy(real, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        calls.push(String(prop));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { bucket, calls };
}

let r2: ReturnType<typeof countingBucket>;

const dataEnv = (overrides: Partial<Env> = {}) =>
  testEnv({ DATA: r2.bucket, DATA_SERVING: 'on', ...overrides });

const read = (
  range: string | null,
  e: Env = dataEnv(),
  file = FILE,
  headers: Record<string, string> = {},
) =>
  send(
    `/data/${file}`,
    {
      headers: {
        Origin: ORIGIN,
        'cf-connecting-ip': IP,
        ...(range === null ? {} : { Range: range }),
        ...headers,
      },
    },
    e,
  );

beforeEach(async () => {
  await workerEnv.DATA.put(FILE, content());
  r2 = countingBucket(workerEnv.DATA);
});

describe('parseRange', () => {
  it.each([
    ['bytes=0-16383', { start: 0, end: 16383 }],
    [' bytes=10-10 ', { start: 10, end: 10 }],
    [`bytes=0-${MAX_RANGE_BYTES - 1}`, { start: 0, end: MAX_RANGE_BYTES - 1 }],
  ])('%j -> %j', (header, expected) => {
    expect(parseRange(header)).toEqual(expected);
  });

  it.each([
    undefined,
    '',
    'bytes=0-',
    'bytes=-500',
    'bytes=5-1',
    'bytes=0-1,4-5',
    'items=0-1',
    `bytes=0-${MAX_RANGE_BYTES}`,
    'bytes=0-99999999999999999',
  ])('%j is refused', (header) => {
    expect(parseRange(header)).toBeNull();
  });
});

describe('GET /data/:file', () => {
  it('serves only the two GB layers, never the baseline', () => {
    expect(DATA_FILES).toEqual(['pins-gb.pmtiles', 'green-gb.pmtiles']);
  });

  it('returns a 206 with the exact bytes, Content-Range and the object ETag', async () => {
    const res = await read('bytes=0-16383');
    expect(res.status).toBe(206);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(content().slice(0, 16384));
    expect(res.headers.get('Content-Range')).toBe(`bytes 0-16383/${SIZE}`);
    expect(res.headers.get('Content-Length')).toBe('16384');
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    const head = await workerEnv.DATA.head(FILE);
    expect(res.headers.get('ETag')).toBe(head!.httpEtag);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400');
    // The app's origin can read the headers the pmtiles client needs.
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(res.headers.get('Access-Control-Expose-Headers')).toMatch(/ETag/);
    expect(res.headers.get('X-Offlead-Cache')).toBe('MISS');
    // One lookup (ETag and size) and one ranged read; never a list.
    expect(r2.calls).toEqual(['head', 'get']);
  });

  it('serves a repeated range from the cache: no new R2 operation', async () => {
    await read('bytes=100-4195');
    expect(r2.calls).toEqual(['head', 'get']);
    for (let i = 0; i < 5; i++) {
      const res = await read('bytes=100-4195');
      expect(res.status).toBe(206);
      expect(res.headers.get('X-Offlead-Cache')).toBe('HIT');
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(content().slice(100, 4196));
    }
    expect(r2.calls).toEqual(['head', 'get']);
  });

  it('a new range costs one get; the cached ETag saves the lookup', async () => {
    await read('bytes=0-16383');
    await read('bytes=20000-20999');
    expect(r2.calls).toEqual(['head', 'get', 'get']);
  });

  it('clamps a range that runs past the end, and answers 416 with the size past it', async () => {
    const res = await read(`bytes=${SIZE - 10}-${SIZE + 500}`);
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe(`bytes ${SIZE - 10}-${SIZE - 1}/${SIZE}`);
    expect((await res.arrayBuffer()).byteLength).toBe(10);

    // pmtiles reads `bytes */size` from a 416 to re-read a small archive whole.
    const past = await read(`bytes=${SIZE}-${SIZE + 10}`);
    expect(past.status).toBe(416);
    expect(past.headers.get('Content-Range')).toBe(`bytes */${SIZE}`);
  });

  it('after a new build, a new range is served (and cached) with the new ETag', async () => {
    const first = await read('bytes=0-99');
    await workerEnv.DATA.put(FILE, content(SIZE, 7));
    const res = await read('bytes=200-299');
    expect(res.status).toBe(206);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(content(SIZE, 7).slice(200, 300));
    expect(res.headers.get('ETag')).not.toBe(first.headers.get('ETag'));
    // The pmtiles client sees the ETag change and re-reads the header.
    const meta = (await (await h.cache.match(metaKey(FILE)))!.json()) as { etag: string };
    expect(`"${meta.etag}"`).toBe(res.headers.get('ETag'));
  });

  describe('refusals happen before any R2 call', () => {
    it.each([undefined, 'off', 'true', 'ON'])('kill switch DATA_SERVING=%j: 503', async (v) => {
      const res = await read('bytes=0-99', dataEnv({ DATA_SERVING: v }));
      expect(res.status).toBe(503);
      expect(res.headers.get('Retry-After')).toBe('3600');
      expect(r2.calls).toEqual([]);
    });

    it('no R2 binding: 503', async () => {
      const res = await read('bytes=0-99', dataEnv({ DATA: undefined }));
      expect(res.status).toBe(503);
    });

    it.each(['counts-gb.json', 'other.pmtiles', 'pins-gb.pmtiles.bak', '..%2Fcounts-gb.json'])(
      '%s is not on the allow-list: 404',
      async (file) => {
        await workerEnv.DATA.put('counts-gb.json', '{}');
        const res = await read('bytes=0-1', dataEnv(), file);
        expect(res.status).toBe(404);
        expect(r2.calls).toEqual([]);
      },
    );

    it.each([null, 'bytes=0-', 'bytes=-100', 'bytes=0-1,5-6', `bytes=0-${MAX_RANGE_BYTES}`])(
      'Range %j: 400 (whole-file and open reads are refused)',
      async (range) => {
        const res = await read(range);
        expect(res.status).toBe(400);
        expect(r2.calls).toEqual([]);
      },
    );

    it('a foreign Origin: 403', async () => {
      const res = await read('bytes=0-99', dataEnv(), FILE, { Origin: 'https://evil.example' });
      expect(res.status).toBe(403);
      expect(r2.calls).toEqual([]);
    });

    it('the per-minute limiter, keyed by IP: 429', async () => {
      const limiter = fakeLimiter(() => true);
      const res = await read('bytes=0-99', dataEnv({ DATA_LIMITER: limiter.binding }));
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toBe('60');
      expect(limiter.keys).toEqual([`ip:${IP}`]);
      expect(r2.calls).toEqual([]);
    });
  });

  describe('daily R2 read budget (D1)', () => {
    it('stops reading R2 once the global budget is spent, but still serves cached ranges', async () => {
      const e = dataEnv({ DATA_R2_DAILY_BUDGET: '2' });
      expect((await read('bytes=0-99', e)).status).toBe(206); // head + get = 2
      const refused = await read('bytes=100-199', e);
      expect(refused.status).toBe(503);
      expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(r2.calls).toEqual(['head', 'get']);
      // Cache hits cost nothing, so they are never refused.
      expect((await read('bytes=0-99', e)).status).toBe(206);
      expect(r2.calls).toEqual(['head', 'get']);
    });

    it("one IP's share runs out before the budget: 429", async () => {
      const e = dataEnv({ DATA_R2_DAILY_IP_SHARE: '3' });
      await read('bytes=0-99', e);
      await read('bytes=100-199', e);
      const res = await read('bytes=200-299', e);
      expect(res.status).toBe(429);
      expect(r2.calls).toEqual(['head', 'get', 'get']);
      // Another address still gets its own share.
      const other = await send(
        `/data/${FILE}`,
        { headers: { Range: 'bytes=200-299', 'cf-connecting-ip': '198.51.100.9' } },
        e,
      );
      expect(other.status).toBe(206);
    });

    it('fails closed when the counters are unavailable (R2 can bill, unlike the routers)', async () => {
      const res = await read('bytes=0-99', dataEnv({ DB: undefined }));
      expect(res.status).toBe(503);
      const broken = {
        prepare: () => {
          throw new Error('D1 down');
        },
      } as unknown as D1Database;
      expect((await read('bytes=0-99', dataEnv({ DB: broken }))).status).toBe(503);
      expect(r2.calls).toEqual([]);
    });

    it('stores only hashed subjects, never the IP', async () => {
      await read('bytes=0-99');
      const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map(
        (r) => r.key,
      );
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.join()).not.toContain(IP);
    });

    it('defaults keep a month of reads under the 10M free Class B operations', () => {
      expect(LIMITS.dataR2DailyBudget * 31).toBeLessThan(10_000_000);
      // Up to 5 D1 rows per read (a new per-IP counter, its deletion, the global counter):
      // data may use at most 15% of D1's 100k free writes a day (test/spend.test.ts sums them all).
      expect(LIMITS.dataR2DailyBudget * WRITES_PER_UNIT.dataR2).toBeLessThanOrEqual(15_000);
      expect(LIMITS.dataR2DailyIpShare).toBeLessThan(LIMITS.dataR2DailyBudget);
    });
  });

  it('an allow-listed file that is not uploaded is a 404, and the miss is remembered', async () => {
    await workerEnv.DATA.delete('green-gb.pmtiles');
    expect((await read('bytes=0-99', dataEnv(), 'green-gb.pmtiles')).status).toBe(404);
    expect((await read('bytes=0-99', dataEnv(), 'green-gb.pmtiles')).status).toBe(404);
    expect(r2.calls).toEqual(['head']);
  });

  it('logs the file, status and R2 reads, never the IP or the range', async () => {
    await read('bytes=1234-5677');
    const line = h.logs.find((l) => l.includes('GET /data'))!;
    expect(JSON.parse(line)).toMatchObject({ file: FILE, status: 206, r2Reads: 2 });
    expect(h.logs.join()).not.toContain(IP);
    expect(h.logs.join()).not.toContain('1234');
  });
});
