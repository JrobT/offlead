import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeoError } from '../../lib/platform/geoError';
import { fixFailure, getFix, lookupPostcode } from './startPointApi';

const POINT = { lat: 51.5, lng: -0.12 };

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
}

afterEach(() => vi.unstubAllGlobals());

describe('lookupPostcode', () => {
  it('returns the point and sends the postcode in a POST body, never in the URL (PRIV-03)', async () => {
    const fetchMock = reply(200, { label: 'SW4 0AA', point: POINT });
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode(' SW4 0AA ')).toEqual({ ok: true, point: POINT });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toMatch(/\/geocode$/);
    expect(String(url)).not.toMatch(/SW4|0AA|\?/);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({ q: 'SW4 0AA' });
  });

  it('says empty without calling the Worker', async () => {
    const fetchMock = reply(200, {});
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPostcode('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([400, 404])('treats a %i as an invalid postcode', async (status) => {
    vi.stubGlobal('fetch', reply(status, { error: 'invalid_request', message: 'no' }));
    expect(await lookupPostcode('XX')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('reports a busy Worker', async () => {
    vi.stubGlobal(
      'fetch',
      reply(429, { error: 'rate_limited', message: 'slow' }, { 'Retry-After': '60' }),
    );
    expect(await lookupPostcode('SW4 0AA')).toEqual({ ok: false, reason: 'busy' });
  });

  it('reports no connection', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await lookupPostcode('SW4 0AA')).toEqual({ ok: false, reason: 'offline' });
  });

  it('reports a server error and a malformed answer as a plain error', async () => {
    vi.stubGlobal('fetch', reply(502, { error: 'upstream_error', message: 'x' }));
    expect(await lookupPostcode('SW4 0AA')).toEqual({ ok: false, reason: 'error' });
    vi.stubGlobal('fetch', reply(200, { nope: true }));
    expect(await lookupPostcode('SW4 0AA')).toEqual({ ok: false, reason: 'error' });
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
