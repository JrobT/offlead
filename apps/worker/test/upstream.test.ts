import { describe, expect, it } from 'vitest';
import { UK_BBOX, inUk } from '../src/geo';
import { hmacHex, sha256Hex } from '../src/hmac';
import { safeUpstreamUrl, upstreamOverride } from '../src/upstream';
import { testEnv } from './helpers';

describe('safeUpstreamUrl', () => {
  it.each([
    'https://gh.example.com',
    'https://gh.example.com/route',
    'http://localhost:8990',
    'http://127.0.0.1:18793/ors',
    'http://[::1]:8990',
  ])('accepts %s', (url) => {
    expect(safeUpstreamUrl(url)).not.toBeNull();
  });

  it.each([
    undefined,
    '',
    'gh.example.com',
    'http://gh.example.com',
    'http://10.0.0.5:8990',
    'http://localhost.example.com',
    'http://evil.com@localhost',
    'ftp://localhost',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://',
  ])('refuses %j', (url) => {
    expect(safeUpstreamUrl(url)).toBeNull();
  });
});

describe('upstreamOverride', () => {
  it('passes safe overrides outside production and ignores everything in production', () => {
    const url = 'http://127.0.0.1:18793/ors';
    expect(upstreamOverride(testEnv(), url)).toBe(url);
    expect(upstreamOverride(testEnv({ ENVIRONMENT: 'production' }), url)).toBeNull();
    expect(
      upstreamOverride(testEnv({ ENVIRONMENT: 'production' }), 'https://ors.example.com'),
    ).toBeNull();
    expect(upstreamOverride(testEnv(), 'http://ors.example.com')).toBeNull();
    expect(upstreamOverride(testEnv(), undefined)).toBeNull();
  });
});

describe('inUk', () => {
  it.each([
    [51.5, -0.12],
    [55.95, -3.19],
    [54.6, -5.93],
    [50.07, -5.71],
    [60.15, -1.15],
    [57.65, -3.3],
  ])('(%s, %s) is inside', (lat, lng) => {
    expect(inUk({ lat, lng })).toBe(true);
  });

  it.each([
    [48.85, 2.35],
    [40.71, -74.0],
    [-33.9, 151.2],
    [0, 0],
    [62, -1],
    [49.5, -2],
    [51.5, 3],
    [51.5, -10],
  ])('(%s, %s) is outside', (lat, lng) => {
    expect(inUk({ lat, lng })).toBe(false);
  });

  it('treats the box edges as inside', () => {
    const [minLng, minLat, maxLng, maxLat] = UK_BBOX;
    expect(inUk({ lat: minLat, lng: minLng })).toBe(true);
    expect(inUk({ lat: maxLat, lng: maxLng })).toBe(true);
  });
});

describe('hmacHex and sha256Hex', () => {
  it('match the standard test vectors', async () => {
    // RFC 4231 test case 2.
    expect(await hmacHex('Jefe', 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('cut to the length asked, and depend on the secret and the message', async () => {
    expect(await hmacHex('k', 'm', 32)).toHaveLength(32);
    expect(await hmacHex('k', 'm')).toHaveLength(64);
    expect(await hmacHex('k', 'm')).not.toBe(await hmacHex('k2', 'm'));
    expect(await hmacHex('k', 'm')).not.toBe(await hmacHex('k', 'm2'));
    expect(await hmacHex('k', 'm', 32)).toBe((await hmacHex('k', 'm')).slice(0, 32));
  });
});
