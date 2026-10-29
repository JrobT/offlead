// T31 security audit: response headers and error bodies; decision 67: the
// routes that took personal data are gone, and no limit reads the address.
import { describe, expect, it, vi } from 'vitest';
import { ApiErrorSchema } from '@offlead/core';
import {
  CELL,
  LONDON,
  ORIGIN,
  PARK,
  get,
  postJson,
  rows,
  send,
  testEnv,
  useHarness,
} from './helpers';

useHarness();
/** The real Cache API, before the harness stubs `caches` for each test. */
const realCaches = caches;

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

    const invalid = await postJson('/loops', { cell: { x: 'x' } });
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

    // A spent global cap.
    const limited = await postJson(
      '/events',
      { events: [{ name: 'app_open' }] },
      testEnv({ EVENTS_DAILY_WRITES: '0' }),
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
      { parkId: PARK, answer: 'yes' },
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

describe('routes removed by decision 67', () => {
  it.each([
    ['POST /geocode', () => postJson('/geocode', { q: 'SW1A 1AA' })],
    ['GET /geocode', () => get('/geocode?q=SW1A%201AA')],
    ['POST /route-home', () => postJson('/route-home', { from: LONDON, to: LONDON })],
  ])('%s answers 404, with the security headers, and calls nothing', async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(404);
    expectSecurityHeaders(res);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
  });
});

describe('no limit reads the client address (decision 67)', () => {
  const state = async () =>
    JSON.stringify(
      await rows(
        "SELECT key, count FROM limit_counters WHERE key NOT LIKE 'loops-req:%' ORDER BY key",
      ),
    );

  it('a flood from one address is refused the same as from many: only the global caps count', async () => {
    const e = testEnv({ REPORTS_DAILY_WRITES: '36' }); // 3 reports at 12 rows
    const one = { 'cf-connecting-ip': '2001:db8:1:2::10' };
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await postJson('/reports', { parkId: PARK, answer: 'yes' }, e, { headers: one });
      statuses.push(res.status);
    }
    // A fresh address, a fresh /64 or no address at all: the cap is spent for everyone.
    for (const headers of [
      { 'cf-connecting-ip': '2001:db8:9:9::1' } as Record<string, string>,
      { 'cf-connecting-ip': '192.0.2.1' },
      {},
    ]) {
      const res = await postJson('/reports', { parkId: PARK, answer: 'yes' }, e, { headers });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([201, 201, 201, 429, 429, 429]);
  });

  it('the same calls with and without cf-connecting-ip leave identical counters', async () => {
    const calls = async (headers: Record<string, string>) => {
      expect(
        (await postJson('/loops', { cell: CELL, targetMeters: 3000 }, testEnv(), { headers }))
          .status,
      ).toBe(200);
      expect(
        (await postJson('/reports', { parkId: PARK, answer: 'yes' }, testEnv(), { headers }))
          .status,
      ).toBe(201);
      expect(
        (await postJson('/events', { events: [{ name: 'app_open' }] }, testEnv(), { headers }))
          .status,
      ).toBe(202);
      expect((await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', testEnv(), headers)).status).toBe(
        200,
      );
    };
    await calls({ 'cf-connecting-ip': '203.0.113.5' });
    const withIp = await state();
    // Start again from nothing: empty tables and an empty loops cache.
    for (const table of ['limit_counters', 'offlead_reports', 'park_scores', 'events_daily']) {
      await rows(`DELETE FROM ${table}`);
    }
    vi.stubGlobal('caches', { default: await realCaches.open('security-second-run') });
    await calls({});
    expect(await state()).toBe(withIp);
  });
});
