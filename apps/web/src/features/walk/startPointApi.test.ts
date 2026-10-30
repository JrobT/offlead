import { encodePostcodeShard } from '@offlead/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeoError } from '../../lib/platform/geoError';
import {
  clearPostcodeCache,
  fixFailure,
  getFix,
  lookupPostcode,
  normalisePostcode,
  postcodeFileUrl,
} from './startPointApi';

const POINT = { lat: 51.5, lng: -0.12 };
// A small fixture area file (public landmark postcodes only, never a personal one).
const SW = encodePostcodeShard('SW', [
  { postcode: 'SW1A 1AA', lat: 51.50101, lng: -0.141563 },
  { postcode: 'SW1A 2AA', lat: 51.50354, lng: -0.12768 },
  { postcode: 'SW4 0AA', lat: 51.4618, lng: -0.1384 },
]);
const BT = encodePostcodeShard('BT', [], {
  sectors: { 'BT1 5': [545_978, -59_305] },
  districts: { BT1: [545_995, -59_287] },
});
const AREAS = ['BT', 'EH', 'SW'];
const opts = { areas: AREAS, release: 'test' };

function serve(files: Record<string, unknown>) {
  return vi.fn(async (url: string) => {
    const body = files[String(url)];
    return body === undefined
      ? new Response('Not found', { status: 404 })
      : new Response(JSON.stringify(body), { status: 200 });
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearPostcodeCache();
});

describe('normalisePostcode', () => {
  it.each([
    ['sw1a 1aa', 'SW1A 1AA'],
    ['SW1A1AA', 'SW1A 1AA'],
    ['  sw4   0aa ', 'SW4 0AA'],
    ['M1 1AE', 'M1 1AE'],
    ['EC1A 1BB', 'EC1A 1BB'],
    ['gir0aa', 'GIR 0AA'],
  ])('reads %j as %s', (input, expected) => {
    expect(normalisePostcode(input)).toBe(expected);
  });

  it.each([
    '',
    'SW1A',
    'SW1A 1A',
    'not a postcode',
    'SW1A 1CC',
    '12345',
    'SW1A 1AA extra',
    'A'.repeat(40),
  ])('refuses %j (outcodes and free text are not supported)', (input) => {
    expect(normalisePostcode(input)).toBeNull();
  });
});

describe('lookupPostcode', () => {
  it('fetches only the area file from our own site and finds the postcode on the phone', async () => {
    const fetchMock = serve({ '/pc/test/SW.json': SW });
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode(' sw1a 1aa ', opts)).toEqual({
      ok: true,
      point: { lat: 51.501, lng: -0.1416 },
      label: 'SW1A 1AA',
      precision: 'postcode',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit | undefined];
    // A same-origin path naming the area only: never the postcode, never another host.
    expect(url).toBe('/pc/test/SW.json');
    expect(url).not.toMatch(/1A|1AA|https?:/i);
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.body).toBeUndefined();
  });

  it('asks for an area file once, however many postcodes are looked up in it', async () => {
    const fetchMock = serve({ '/pc/test/SW.json': SW });
    vi.stubGlobal('fetch', fetchMock);
    expect((await lookupPostcode('SW1A 2AA', opts)).ok).toBe(true);
    expect((await lookupPostcode('SW4 0AA', opts)).ok).toBe(true);
    expect(await lookupPostcode('SW9 9ZZ', opts)).toEqual({ ok: false, reason: 'invalid' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('finds a real postcode missing from the data (newer than Code-Point Open) near its neighbours', async () => {
    vi.stubGlobal('fetch', serve({ '/pc/test/SW.json': SW }));
    expect(await lookupPostcode('SW1A 1ZZ', opts)).toEqual({
      ok: true,
      point: { lat: 51.501, lng: -0.1416 },
      label: 'SW1A 1ZZ',
      precision: 'sector',
    });
    expect(await lookupPostcode('SW4 9ZZ', opts)).toEqual({
      ok: true,
      point: { lat: 51.4618, lng: -0.1384 },
      label: 'SW4 9ZZ',
      precision: 'district',
    });
  });

  it('finds a Northern Ireland postcode by its sector, then its district', async () => {
    vi.stubGlobal('fetch', serve({ '/pc/test/BT.json': BT }));
    expect(await lookupPostcode('BT1 5GS', opts)).toEqual({
      ok: true,
      point: { lat: 54.5978, lng: -5.9305 },
      label: 'BT1 5GS',
      precision: 'sector',
    });
    expect(await lookupPostcode('BT1 3AA', opts)).toMatchObject({
      ok: true,
      precision: 'district',
    });
    expect(await lookupPostcode('BT99 1AA', opts)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('says empty without fetching anything', async () => {
    const fetchMock = serve({});
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode('   ', opts)).toEqual({ ok: false, reason: 'empty' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses something that is not a postcode, or an area that does not exist, without a request', async () => {
    const fetchMock = serve({});
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode('not a postcode', opts)).toEqual({ ok: false, reason: 'invalid' });
    expect(await lookupPostcode('SW1A', opts)).toEqual({ ok: false, reason: 'invalid' });
    expect(await lookupPostcode('ZZ9 9ZZ', opts)).toEqual({ ok: false, reason: 'invalid' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says we have no data for the Channel Islands and the Isle of Man, without a request', async () => {
    const fetchMock = serve({});
    vi.stubGlobal('fetch', fetchMock);
    for (const postcode of ['JE2 3AB', 'GY1 1AA', 'IM1 1AA']) {
      expect(await lookupPostcode(postcode, opts)).toEqual({ ok: false, reason: 'unsupported' });
    }
    // A build without the BT file says the same for Northern Ireland.
    expect(await lookupPostcode('BT1 5GS', { ...opts, areas: ['SW'] })).toEqual({
      ok: false,
      reason: 'unsupported',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('without a list of areas (dev, tests) tries the file and reads a 404 as unknown', async () => {
    const fetchMock = serve({});
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode('ZZ9 9ZZ', { areas: [], release: 'dev' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(await lookupPostcode('JE2 3AB', { areas: [], release: 'dev' })).toEqual({
      ok: false,
      reason: 'unsupported',
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/pc/dev/ZZ.json',
      '/pc/dev/JE.json',
    ]);
  });

  it('reports no connection when the file cannot be fetched, and asks again next time', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await lookupPostcode('SW1A 1AA', opts)).toEqual({ ok: false, reason: 'offline' });
    vi.stubGlobal('fetch', serve({ '/pc/test/SW.json': SW }));
    expect((await lookupPostcode('SW1A 1AA', opts)).ok).toBe(true);
  });

  it('still looks up with the phone offline when the file is on the phone (the Android app)', async () => {
    vi.stubGlobal('fetch', serve({ '/pc/test/SW.json': SW }));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      expect((await lookupPostcode('SW1A 1AA', opts)).ok).toBe(true);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([500, 503])(
    'reports a %i, a broken file and the wrong file as a plain error',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('oops', { status })),
      );
      expect(await lookupPostcode('SW1A 1AA', opts)).toEqual({ ok: false, reason: 'error' });
      // An HTML page (a host's fallback) where the file should be.
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('<html>', { status: 200 })),
      );
      expect(await lookupPostcode('SW1A 1AA', opts)).toEqual({ ok: false, reason: 'error' });
      vi.stubGlobal('fetch', serve({ '/pc/test/SW.json': { ...SW, area: 'SE' } }));
      expect(await lookupPostcode('SW1A 1AA', opts)).toEqual({ ok: false, reason: 'error' });
      vi.stubGlobal('fetch', serve({ '/pc/test/SW.json': { ...SW, v: 2 } }));
      expect(await lookupPostcode('SW1A 1AA', opts)).toEqual({ ok: false, reason: 'error' });
    },
  );

  it('passes the caller abort on, and rethrows it rather than calling it offline', async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        controller.abort();
        throw init.signal?.reason ?? new Error('aborted');
      }),
    );
    await expect(
      lookupPostcode('SW1A 1AA', { ...opts, signal: controller.signal }),
    ).rejects.toBeDefined();
  });

  it('builds file paths from the area alone', () => {
    expect(postcodeFileUrl('EH', '2026-08-abcd1234')).toBe('/pc/2026-08-abcd1234/EH.json');
    expect(postcodeFileUrl('../x', 'r')).toBe('/pc/r/..%2Fx.json');
  });
});

describe('getFix', () => {
  it('returns the position', async () => {
    const fix = await getFix(async () => ({ ...POINT, t: 1, accuracy: 5 }));
    expect(fix).toEqual({ ok: true, point: POINT });
  });

  it('maps a refusal and any other failure', async () => {
    expect(await getFix(() => Promise.reject(new GeoError('denied', 'no')))).toEqual({
      ok: false,
      reason: 'refused',
    });
    expect(await getFix(() => Promise.reject(new GeoError('timeout', 'slow')))).toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });
});

describe('getFix: location off or refused', () => {
  const fail = (code: ConstructorParameters<typeof GeoError>[0]) => async () => {
    throw new GeoError(code, 'x');
  };

  it('returns the point on success', async () => {
    expect(await getFix(async () => POINT)).toEqual({ ok: true, point: POINT });
  });

  it.each([
    ['denied', 'refused'],
    ['off', 'off'],
    ['unavailable', 'unavailable'],
    ['timeout', 'unavailable'],
    ['failed', 'unavailable'],
  ] as const)('maps a %s GeoError to %s', async (code, reason) => {
    expect(await getFix(fail(code))).toEqual({ ok: false, reason });
  });

  it('treats any other error as unavailable, never as a refusal', () => {
    expect(fixFailure(new Error('boom'))).toBe('unavailable');
    expect(fixFailure('boom')).toBe('unavailable');
  });
});
