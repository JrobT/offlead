import { describe, expect, it } from 'vitest';
import { ApiErrorSchema, GeocodeResponseSchema } from '@offlead/core';
import { geocodeCacheKey, normalisePostcode } from '../src/geocode';
import { postcodesNotFound, postcodesSw40aa, postcodesTerminated } from './fixtures';
import {
  COORD_NEEDLES,
  LIMITS_SECRET,
  ORIGIN,
  fakeLimiter,
  get,
  json,
  postJson,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

const found = () => h.mock({ postcodes: () => Response.json(postcodesSw40aa) });
/** POST /geocode {q}: the app's lookup since PRIV-03. */
const geocode = (q: string, e = testEnv(), headers: Record<string, string> = {}) =>
  postJson('/geocode', { q }, e, { headers });
/** GET /geocode?q=: deprecated, kept for one release of older builds. */
const geocodeGet = (q: string, e = testEnv(), headers: Record<string, string> = {}) =>
  get(`/geocode?q=${encodeURIComponent(q)}`, e, headers);
const cacheKey = (postcode: string) => geocodeCacheKey(postcode, LIMITS_SECRET);

describe('normalisePostcode', () => {
  it.each([
    ['SW4 0AA', 'SW4 0AA'],
    ['sw4 0aa', 'SW4 0AA'],
    ['SW40AA', 'SW4 0AA'],
    ['  sw4   0aa ', 'SW4 0AA'],
    ['M1 1AE', 'M1 1AE'],
    ['M60 1NW', 'M60 1NW'],
    ['CR2 6XH', 'CR2 6XH'],
    ['DN55 1PT', 'DN55 1PT'],
    ['W1A 1HQ', 'W1A 1HQ'],
    ['EC1A 1BB', 'EC1A 1BB'],
    ['gir 0aa', 'GIR 0AA'],
  ])('%j -> %j', (input, expected) => {
    expect(normalisePostcode(input)).toBe(expected);
  });

  it.each([
    '',
    '   ',
    'hello',
    'SW4',
    '12345',
    'SW4 0',
    'SW4 0CC', // C, I, K, M, O and V are never in the inward code
    'SW4 0AAA',
    'SWW4 0AA',
    '1W4 0AA',
    'SW4 0AA; DROP TABLE x',
    'SW4 0AA/../..',
    'SW4%200AA',
    'A'.repeat(40),
    '51.4617,-0.1385',
  ])('%j is not a UK postcode', (input) => {
    expect(normalisePostcode(input)).toBeNull();
  });
});

describe('POST /geocode', () => {
  it('returns a GeocodeResponse for a UK postcode, via postcodes.io', async () => {
    found();
    const res = await geocode('SW4 0AA');
    expect(res.status).toBe(200);
    const out = GeocodeResponseSchema.parse(await res.json());
    expect(out).toEqual({ label: 'SW4 0AA', point: { lat: 51.46174, lng: -0.13853 } });
    const [call] = h.callsOf('postcodes');
    expect(call!.url).toBe('https://api.postcodes.io/postcodes/SW40AA');
    // No key is sent to postcodes.io.
    expect(call!.headers.has('Authorization')).toBe(false);
  });

  it.each(['sw4 0aa', 'SW40AA', ' SW4  0AA '])('normalises %j before the lookup', async (q) => {
    found();
    expect((await geocode(q)).status).toBe(200);
    expect(h.callsOf('postcodes')[0]!.url).toMatch(/\/postcodes\/SW40AA$/);
  });

  it('keeps the postcode out of the cache key: only its HMAC under LIMITS_SECRET is there', async () => {
    const key = await cacheKey('SW4 0AA');
    expect(key.url).toMatch(/^https:\/\/cache\.offlead\.invalid\/geocode\/v3\?h=[a-f0-9]{64}$/);
    expect(key.url).not.toMatch(/SW4|0AA/i);
    // Any spelling of the postcode, after normalising, is the same key.
    expect((await cacheKey('SW4 0AA')).url).toBe(key.url);
    expect((await cacheKey('SW4 0AB')).url).not.toBe(key.url);
    expect((await geocodeCacheKey('SW4 0AA', 'another-secret')).url).not.toBe(key.url);
  });

  it('without LIMITS_SECRET, still answers but caches nothing (no reversible key)', async () => {
    found();
    const e = testEnv({ LIMITS_SECRET: undefined });
    expect((await geocode('SW4 0AA', e)).status).toBe(200);
    expect((await geocode('SW4 0AA', e)).status).toBe(200);
    expect(h.callsOf('postcodes')).toHaveLength(2);
    expect(h.logs.join('\n')).toContain('missing_limits_secret');
  });

  it('ignores POSTCODES_URL in production and when it is not https or localhost', async () => {
    found();
    await geocode(
      'SW4 0AA',
      testEnv({ POSTCODES_URL: 'http://127.0.0.1:9', ENVIRONMENT: 'production' }),
    );
    expect(h.callsOf('postcodes')[0]!.url).toBe('https://api.postcodes.io/postcodes/SW40AA');
    h.calls.length = 0;
    await geocode('SW4 0AB', testEnv({ POSTCODES_URL: 'http://postcodes.example.com' }));
    expect(h.callsOf('postcodes')[0]!.url).toBe('https://api.postcodes.io/postcodes/SW40AB');
    h.calls.length = 0;
    await geocode('SW4 0AD', testEnv({ POSTCODES_URL: 'ftp://127.0.0.1' }));
    expect(h.callsOf('postcodes')[0]!.url).toBe('https://api.postcodes.io/postcodes/SW40AD');
  });

  it('can be pointed at another host, for local fakes', async () => {
    found();
    await geocode('SW4 0AA', testEnv({ POSTCODES_URL: 'http://127.0.0.1:9/' }));
    expect(h.callsOf('postcodes')[0]!.url).toBe('http://127.0.0.1:9/postcodes/SW40AA');
  });

  it('caches a found postcode for 30 days (real Cache API) and answers repeats without upstream', async () => {
    found();
    await geocode('SW4 0AA');
    expect(h.callsOf('postcodes')).toHaveLength(1);
    const key = await cacheKey('SW4 0AA');
    const stored = await h.cache.match(key);
    expect(stored!.headers.get('Cache-Control')).toBe('public, max-age=2592000');

    // Any spelling of the same postcode hits the same entry.
    const again = await geocode('sw40aa');
    expect(again.status).toBe(200);
    expect(GeocodeResponseSchema.parse(await again.json()).label).toBe('SW4 0AA');
    expect(h.callsOf('postcodes')).toHaveLength(1);
    const line = JSON.parse(h.logs.filter((l) => l.includes('POST /geocode')).at(-1)!);
    expect(line).toMatchObject({ status: 200, cached: true });
  });

  it('answers 404 not_found for an unknown postcode, and remembers it for a day', async () => {
    h.mock({ postcodes: () => Response.json(postcodesNotFound, { status: 404 }) });
    const res = await geocode('SW4 0AB');
    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('not_found');
    expect(h.callsOf('postcodes')).toHaveLength(1);
    expect((await geocode('SW4 0AB')).status).toBe(404);
    expect(h.callsOf('postcodes')).toHaveLength(1);
    const stored = await h.cache.match(await cacheKey('SW4 0AB'));
    expect(stored!.headers.get('Cache-Control')).toBe('public, max-age=86400');
  });

  it('treats a terminated postcode (no position) as not found', async () => {
    h.mock({ postcodes: () => Response.json(postcodesTerminated) });
    const res = await geocode('SW4 9ZZ');
    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('not_found');
  });

  it.each([
    ['empty', ''],
    ['not a postcode', 'Clapham Common'],
    ['injection', 'SW4 0AA/../admin'],
    ['too long', 'A'.repeat(100)],
  ])('rejects %s with 400 invalid_request and no upstream call', async (_name, q) => {
    const res = await geocode(q);
    expect(res.status).toBe(400);
    const err = ApiErrorSchema.parse(await res.json());
    expect(err.error).toBe('invalid_request');
    expect(err.message).toContain('UK postcode');
    expect(h.calls).toHaveLength(0);
  });

  it.each([
    ['no q', {}],
    ['q not a string', { q: 51.46 }],
    ['not JSON', 'SW4 0AA'],
  ])('rejects a body with %s with 400 invalid_request, and does not echo it', async (_n, body) => {
    const res = await postJson('/geocode', body);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(h.calls).toHaveLength(0);
    expect(h.logs.join('\n')).not.toContain('51.46');
  });

  it('applies the POST guards: JSON only (415), a small body (413)', async () => {
    const plain = await send('/geocode', {
      method: 'POST',
      body: JSON.stringify({ q: 'SW4 0AA' }),
      headers: { 'Content-Type': 'text/plain', Origin: ORIGIN },
    });
    expect(plain.status).toBe(415);
    const big = await postJson('/geocode', { q: 'SW4 0AA', pad: 'x'.repeat(400) });
    expect(big.status).toBe(413);
    expect(h.calls).toHaveLength(0);
  });

  it('never echoes the query back in an error', async () => {
    const res = await geocode('Clapham Common');
    expect(await res.text()).not.toContain('Clapham');
  });

  it('maps upstream failures: 500 and network errors to 502, 429 to 503', async () => {
    h.mock({ postcodes: () => new Response('boom', { status: 500 }) });
    const bad = await geocode('SW4 0AA');
    expect(bad.status).toBe(502);
    expect(ApiErrorSchema.parse(await bad.json()).error).toBe('upstream_error');

    h.mock({
      postcodes: () => {
        throw new TypeError('network down');
      },
    });
    expect((await geocode('SW4 0AA')).status).toBe(502);

    h.mock({ postcodes: () => Response.json({ weird: true }) });
    expect((await geocode('SW4 0AA')).status).toBe(502);

    h.mock({ postcodes: () => new Response('slow down', { status: 429 }) });
    const busy = await geocode('SW4 0AA');
    expect(busy.status).toBe(503);
    expect(busy.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await busy.json()).error).toBe('upstream_busy');
  });

  it('does not cache failures', async () => {
    h.mock({ postcodes: () => new Response('boom', { status: 500 }) });
    await geocode('SW4 0AA');
    found();
    expect((await geocode('SW4 0AA')).status).toBe(200);
  });

  it('is rate limited per IP: 429 with Retry-After, no upstream call', async () => {
    const l = fakeLimiter((key) => key === 'ip:203.0.113.5');
    const e = testEnv({ API_LIMITER: l.binding });
    const res = await geocode('SW4 0AA', e, { 'cf-connecting-ip': '203.0.113.5' });
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
    expect(h.calls).toHaveLength(0);
    found();
    expect((await geocode('SW4 0AA', e, { 'cf-connecting-ip': '203.0.113.6' })).status).toBe(200);
    expect(l.keys).toEqual(['ip:203.0.113.5', 'ip:203.0.113.6']);
  });

  it('is rate limited by the real local binding (20 a minute per IP)', async () => {
    const { env } = await import('cloudflare:workers');
    found();
    const e = testEnv({ API_LIMITER: env.API_LIMITER });
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      statuses.push((await geocode('SW4 0AA', e, { 'cf-connecting-ip': '203.0.113.88' })).status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it('never logs the postcode or its position, on any path', async () => {
    found();
    await geocode('SW4 0AA'); // miss
    await geocode('SW4 0AA'); // hit
    await geocode('sw4 0aa');
    await geocode('Clapham Common'); // invalid
    h.mock({ postcodes: () => Response.json(postcodesNotFound, { status: 404 }) });
    await geocode('SW4 0AB'); // not found
    h.mock({ postcodes: () => new Response('boom SW4 0AA', { status: 500 }) });
    await geocode('SW4 0AC'); // upstream failure
    const all = h.logs.join('\n');
    expect(h.logs.length).toBeGreaterThan(0);
    for (const needle of ['SW4', 'SW40', '0AA', '0AB', '0AC', 'sw4', 'Clapham', ...COORD_NEEDLES]) {
      expect(all, `logs contain ${needle}`).not.toContain(needle);
    }
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /geocode'))!);
    expect(Object.keys(line).sort()).toEqual(['cached', 'latencyMs', 'route', 'status']);
  });

  it('rejects a foreign Origin with 403, allows no Origin, and sets CORS for allowed ones', async () => {
    found();
    const bad = await geocode('SW4 0AA', testEnv(), { Origin: 'https://evil.example' });
    expect(bad.status).toBe(403);
    expect(ApiErrorSchema.parse(await bad.json()).error).toBe('forbidden');
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    expect(h.calls).toHaveLength(0);

    const none = await send('/geocode', {
      method: 'POST',
      body: JSON.stringify({ q: 'SW4 0AA' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(none.status).toBe(200);

    const ok = await geocode('SW4 0AA');
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect((await json<{ label: string }>(ok)).label).toBe('SW4 0AA');
  });

  it('answers a CORS preflight for POST with a JSON body', async () => {
    const res = await send(
      '/geocode',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5173',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      },
      testEnv(),
    );
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });
});

describe('GET /geocode (deprecated: kept one release for older builds)', () => {
  it('answers like POST, from the same cache, and says it is deprecated', async () => {
    found();
    const res = await geocodeGet('SW4 0AA');
    expect(res.status).toBe(200);
    expect(res.headers.get('Deprecation')).toBe('true');
    expect(GeocodeResponseSchema.parse(await res.json()).label).toBe('SW4 0AA');
    expect((await geocode('sw40aa')).status).toBe(200);
    expect(h.callsOf('postcodes')).toHaveLength(1);
    const line = JSON.parse(h.logs.find((l) => l.includes('GET /geocode'))!);
    expect(line).toMatchObject({ status: 200, cached: false });
  });

  it.each([
    ['nothing', '/geocode'],
    ['empty', '/geocode?q='],
    ['not a postcode', '/geocode?q=Clapham%20Common'],
    ['too long', `/geocode?q=${'A'.repeat(100)}`],
  ])('rejects %s with 400 invalid_request and no upstream call', async (_name, path) => {
    const res = await get(path);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).message).toContain('UK postcode');
    expect(h.calls).toHaveLength(0);
  });

  it('keeps the limits and the Origin check', async () => {
    const l = fakeLimiter(() => true);
    expect((await geocodeGet('SW4 0AA', testEnv({ API_LIMITER: l.binding }))).status).toBe(429);
    expect(
      (await geocodeGet('SW4 0AA', testEnv(), { Origin: 'https://evil.example' })).status,
    ).toBe(403);
    expect(h.calls).toHaveLength(0);
  });

  it('never logs the postcode', async () => {
    found();
    await geocodeGet('SW4 0AA');
    await geocodeGet('Clapham Common');
    for (const needle of ['SW4', '0AA', 'Clapham', ...COORD_NEEDLES]) {
      expect(h.logs.join('\n')).not.toContain(needle);
    }
  });
});
