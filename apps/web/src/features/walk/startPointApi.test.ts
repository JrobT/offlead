import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeoError } from '../../lib/platform/geoError';
import { fixFailure, getFix, lookupPostcode, normalisePostcode } from './startPointApi';

const POINT = { lat: 51.5, lng: -0.12 };

/** What postcodes.io answers for a live postcode (only the fields we read, plus noise). */
const found = (postcode: string, latitude: number | null = POINT.lat, longitude = POINT.lng) => ({
  status: 200,
  result: { postcode, latitude, longitude, country: 'England', outcode: postcode.split(' ')[0] },
});

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
}

afterEach(() => vi.unstubAllGlobals());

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
  it('asks postcodes.io with a GET, the postcode URL-encoded in the path, and returns the point and label', async () => {
    const fetchMock = reply(200, found('SW1A 1AA'));
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode(' sw1a 1aa ')).toEqual({
      ok: true,
      point: POINT,
      label: 'SW1A 1AA',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(String(url)).toBe('https://api.postcodes.io/postcodes/SW1A1AA');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.body).toBeUndefined();
  });

  it('sends the postcode nowhere but postcodes.io', async () => {
    const fetchMock = reply(200, found('SW1A 1AA'));
    vi.stubGlobal('fetch', fetchMock);
    await lookupPostcode('SW1A 1AA');
    for (const [url] of fetchMock.mock.calls as unknown as [string][]) {
      expect(new URL(String(url)).origin).toBe('https://api.postcodes.io');
    }
  });

  it('says empty without calling anyone', async () => {
    const fetchMock = reply(200, {});
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses something that is not a postcode without a request', async () => {
    const fetchMock = reply(200, {});
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode('not a postcode')).toEqual({ ok: false, reason: 'invalid' });
    expect(await lookupPostcode('SW1A')).toEqual({ ok: false, reason: 'invalid' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('treats a 404 as a postcode we do not know', async () => {
    vi.stubGlobal('fetch', reply(404, { status: 404, error: 'Postcode not found' }));
    expect(await lookupPostcode('SW1A 1AA')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('treats a terminated postcode (no position) as unknown', async () => {
    vi.stubGlobal('fetch', reply(200, found('SW1A 1AA', null, null as unknown as number)));
    expect(await lookupPostcode('SW1A 1AA')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('reports a busy postcodes.io on 429', async () => {
    vi.stubGlobal('fetch', reply(429, { status: 429, error: 'Too many requests' }));
    expect(await lookupPostcode('SW1A 1AA')).toEqual({ ok: false, reason: 'busy' });
  });

  it('reports no connection when the request fails or times out', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await lookupPostcode('SW1A 1AA')).toEqual({ ok: false, reason: 'offline' });
  });

  it('reports no connection without asking when the phone is offline', async () => {
    const fetchMock = reply(200, found('SW1A 1AA'));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      expect(await lookupPostcode('SW1A 1AA')).toEqual({ ok: false, reason: 'offline' });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([500, 502, 503])(
    'reports a %i and a malformed answer as a plain error',
    async (status) => {
      vi.stubGlobal('fetch', reply(status, { error: 'upstream' }));
      expect(await lookupPostcode('SW1A 1AA')).toEqual({ ok: false, reason: 'error' });
      vi.stubGlobal('fetch', reply(200, { nope: true }));
      expect(await lookupPostcode('SW1A 1AA')).toEqual({ ok: false, reason: 'error' });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('<html>', { status: 200 })),
      );
      expect(await lookupPostcode('SW1A 1AA')).toEqual({ ok: false, reason: 'error' });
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
    await expect(lookupPostcode('SW1A 1AA', { signal: controller.signal })).rejects.toBeDefined();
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
