// T31 security audit: response headers, error bodies and the per-IP subject.
import { describe, expect, it } from 'vitest';
import { ApiErrorSchema } from '@offlead/core';
import { ipv6Prefix64 } from '../src/guards';
import {
  HASH,
  ORIGIN,
  PARK,
  fakeLimiter,
  get,
  postJson,
  send,
  testEnv,
  useHarness,
} from './helpers';

useHarness();

function expectSecurityHeaders(res: Response): void {
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('x-frame-options')).toBe('DENY');
  expect(res.headers.get('content-security-policy')).toBe(
    "default-src 'none'; frame-ancestors 'none'",
  );
  expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('x-powered-by')).toBeNull();
}

describe('security headers', () => {
  it('are on a normal response', async () => {
    expectSecurityHeaders(await get('/health'));
  });

  it('are on errors: 404, 400, 403, 415 and 429', async () => {
    const notFound = await get('/nope');
    expect(notFound.status).toBe(404);
    expectSecurityHeaders(notFound);

    const invalid = await postJson('/loops', { start: { lat: 'x' } });
    expect(invalid.status).toBe(400);
    expectSecurityHeaders(invalid);

    const foreign = await send('/loops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: '{}',
    });
    expect(foreign.status).toBe(403);
    expectSecurityHeaders(foreign);

    const plain = await send('/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: ORIGIN },
      body: '{}',
    });
    expect(plain.status).toBe(415);
    expectSecurityHeaders(plain);

    const limited = await get(
      '/geocode?q=SW1A%201AA',
      testEnv({ API_LIMITER: fakeLimiter(() => true).binding }),
    );
    expect(limited.status).toBe(429);
    expectSecurityHeaders(limited);
  });

  it('are on a CORS preflight, which still reflects only allowed origins', async () => {
    const preflight = (origin: string) =>
      send('/loops', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      });
    const ok = await preflight(ORIGIN);
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(ok.headers.get('vary')).toContain('Origin');
    expectSecurityHeaders(ok);

    const bad = await preflight('https://evil.example');
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    expect(bad.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('are on an unexpected 500, whose body is generic', async () => {
    // A database that throws reaches app.onError.
    const broken = {
      prepare: () => {
        throw new Error('D1_ERROR: no such table: parks SELECT secret_column FROM x');
      },
      batch: () => Promise.reject(new Error('boom')),
    } as unknown as D1Database;
    const res = await postJson(
      '/reports',
      { parkId: PARK, answer: 'yes', installHash: HASH },
      testEnv({ DB: broken }),
    );
    expect(res.status).toBe(500);
    expectSecurityHeaders(res);
    const text = await res.text();
    expect(ApiErrorSchema.parse(JSON.parse(text))).toEqual({
      error: 'internal',
      message: 'Something went wrong.',
    });
    expect(text).not.toMatch(/D1_ERROR|secret_column|at .*\.ts/);
  });
});

describe('ipv6Prefix64', () => {
  it('cuts IPv6 addresses to their /64, in every spelling', () => {
    expect(ipv6Prefix64('2001:db8:aaaa:1::1')).toBe('2001:db8:aaaa:1::/64');
    expect(ipv6Prefix64('2001:0DB8:AAAA:0001:ffff:ffff:ffff:fffe')).toBe('2001:db8:aaaa:1::/64');
    expect(ipv6Prefix64('2001:db8::')).toBe('2001:db8:0:0::/64');
    expect(ipv6Prefix64('::1')).toBe('0:0:0:0::/64');
    expect(ipv6Prefix64('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
  });

  it('gives the IPv4 address of an IPv4-mapped address', () => {
    expect(ipv6Prefix64('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('is null for IPv4 and for anything that is not an address', () => {
    for (const raw of ['203.0.113.7', '', 'unknown', '1::2::3', '1:2:3:4:5:6:7:8:9', '1:2::g']) {
      expect(ipv6Prefix64(raw)).toBeNull();
    }
    expect(ipv6Prefix64('1:2:3:4:5:6:7::8')).toBeNull();
  });
});

describe('per-IP limits key IPv6 callers by /64 (finding S-1)', () => {
  const report = (installHash: string, ip: string) =>
    postJson('/reports', { parkId: PARK, answer: 'yes', installHash }, testEnv(), {
      headers: { 'cf-connecting-ip': ip },
    });

  it('refuses ballot stuffing from fresh addresses in one /64', async () => {
    expect((await report('c'.repeat(64), '2001:db8:1:2::10')).status).toBe(201);
    for (const [hash, ip] of [
      ['d'.repeat(64), '2001:db8:1:2::11'],
      ['e'.repeat(64), '2001:db8:1:2:dead:beef:0:1'],
      ['f'.repeat(64), '2001:0db8:0001:0002:ffff::'],
    ] as const) {
      expect((await report(hash, ip)).status).toBe(409);
    }
  });

  it('still accepts a report from another /64', async () => {
    expect((await report('c'.repeat(64), '2001:db8:1:2::10')).status).toBe(201);
    expect((await report('d'.repeat(64), '2001:db8:1:3::10')).status).toBe(201);
  });

  it('shares the per-minute limiter key across a /64', async () => {
    const limiter = fakeLimiter();
    for (const ip of ['2001:db8:9:9::1', '2001:db8:9:9::2']) {
      await get('/geocode?q=SW1A%201AA', testEnv({ API_LIMITER: limiter.binding }), {
        'cf-connecting-ip': ip,
      });
    }
    expect(limiter.keys).toEqual(['ip:2001:db8:9:9::/64', 'ip:2001:db8:9:9::/64']);
  });
});
