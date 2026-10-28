import { describe, expect, it } from 'vitest';
import { LoopsResponseSchema, RouteHomeResponseSchema } from '@offlead/core';
import { breakerFor } from '../src/breaker';
import { createRouters } from '../src/router';
import { GraphHopperRouter } from '../src/router/graphhopper';
import { graphHopperLoop, loopBySeed } from './fixtures';
import { GH_TOKEN, GH_URL, LONDON, SECRET, ghEnv, json, postJson, useHarness } from './helpers';

const h = useHarness();

const TO = { lat: 51.470912, lng: -0.151377 };
const loops = (payload: unknown, e = ghEnv()) => postJson('/loops', payload, e);
// 5000 m: above the oversampling limit, so 6 loops asked = 6 GraphHopper calls.
const loopsBody = { start: LONDON, targetMeters: 5000, count: 6, installHash: 'a'.repeat(64) };

describe('GRAPHHOPPER_TOKEN: the private endpoint', () => {
  it('sends the token as a bearer token on loops and on walking home', async () => {
    h.mock({ graphhopper: () => Response.json(graphHopperLoop(0)) });
    const router = new GraphHopperRouter({ url: GH_URL, token: GH_TOKEN });
    await router.loop(LONDON, 3000, 0);
    await router.route(LONDON, TO);
    const calls = h.callsOf('graphhopper');
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call.headers.get('Authorization')).toBe(`Bearer ${GH_TOKEN}`);
  });

  it('trims the secret, so one pasted with a newline still makes a valid header', async () => {
    h.mock({ graphhopper: () => Response.json(graphHopperLoop(0)) });
    await new GraphHopperRouter({ url: GH_URL, token: `  ${GH_TOKEN}\n` }).loop(LONDON, 3000, 0);
    expect(h.callsOf('graphhopper')[0]!.headers.get('Authorization')).toBe(`Bearer ${GH_TOKEN}`);
  });

  it.each(['', '   ', '\n', undefined])(
    'sends no Authorization for the token %j',
    async (token) => {
      h.mock({ graphhopper: () => Response.json(graphHopperLoop(0)) });
      await new GraphHopperRouter({ url: GH_URL, token }).loop(LONDON, 3000, 0);
      expect(h.callsOf('graphhopper')[0]!.headers.has('Authorization')).toBe(false);
    },
  );

  it('takes the token from the GRAPHHOPPER_TOKEN env var', async () => {
    h.mock({ graphhopper: () => Response.json(graphHopperLoop(0)) });
    const [gh] = createRouters(ghEnv({ GRAPHHOPPER_TOKEN: 'from-env-token' }));
    await gh!.loop(LONDON, 3000, 0);
    expect(h.callsOf('graphhopper')[0]!.headers.get('Authorization')).toBe('Bearer from-env-token');
  });

  it('keeps the two credentials apart: ORS never sees the GraphHopper token, nor the reverse', async () => {
    h.mock({ graphhopper: () => new Response('down', { status: 503 }) });
    await loops(loopsBody);
    expect(h.callsOf('ors').length).toBeGreaterThan(0);
    for (const call of h.callsOf('ors')) {
      expect(call.headers.get('Authorization')).toBe(SECRET);
      expect(JSON.stringify([...call.headers.entries()])).not.toContain(GH_TOKEN);
      expect(JSON.stringify(call.body)).not.toContain(GH_TOKEN);
    }
    for (const call of h.callsOf('graphhopper')) {
      expect(JSON.stringify([...call.headers.entries()])).not.toContain(SECRET);
    }
  });
});

describe('GraphHopper down or private-endpoint refusal: ORS covers', () => {
  // 401/403: the proxy refused the token (rotated or mismatched); 404: a proxy path
  // rule; 502/503/504: the proxy or the box is down; 530: a tunnel with no origin.
  it.each([401, 403, 404, 502, 503, 504, 530])(
    'POST /loops: GraphHopper answers %i, ORS answers, the token is not echoed or logged',
    async (status) => {
      h.mock({ graphhopper: () => new Response('refused', { status }) });
      const res = await loops(loopsBody);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(LoopsResponseSchema.parse(JSON.parse(text)).candidates.length).toBeGreaterThan(0);
      expect(text).not.toContain(GH_TOKEN);
      expect(h.logs.join('\n')).not.toContain(GH_TOKEN);
      const line = JSON.parse(h.logs.find((l) => l.includes('POST /loops'))!);
      expect(line).toMatchObject({ router: 'ors', fallback: true, status: 200 });
      // Every GraphHopper call carried the token; ORS got the rest of the work.
      for (const call of h.callsOf('graphhopper')) {
        expect(call.headers.get('Authorization')).toBe(`Bearer ${GH_TOKEN}`);
      }
    },
  );

  it('POST /loops: unreachable (connection refused) and a proxy HTML page with status 200', async () => {
    h.mock({
      graphhopper: () => {
        throw new TypeError('connect failed');
      },
    });
    expect((await loops(loopsBody)).status).toBe(200);
    expect(h.callsOf('ors').length).toBeGreaterThan(0);

    h.calls.length = 0;
    breakerFor('graphhopper').reset();
    h.mock({ graphhopper: () => new Response('<html>Bad gateway</html>', { status: 200 }) });
    const res = await loops({ ...loopsBody, targetMeters: 5100 });
    expect(res.status).toBe(200);
    expect(LoopsResponseSchema.parse(await res.json()).candidates.length).toBeGreaterThan(0);
    expect(h.callsOf('ors').length).toBeGreaterThan(0);
  });

  it('a 5xx outage opens the GraphHopper breaker, so the next request goes straight to ORS', async () => {
    h.mock({ graphhopper: () => new Response('down', { status: 502 }) });
    await loops(loopsBody);
    expect(breakerFor('graphhopper').isBusy()).toBe(true);
    h.calls.length = 0;
    h.mock();
    const res = await loops({ ...loopsBody, targetMeters: 5200 });
    expect(res.status).toBe(200);
    expect(h.callsOf('graphhopper')).toHaveLength(0);
    expect(h.callsOf('ors').length).toBeGreaterThan(0);
  });

  it('a refused token (401) opens the GraphHopper breaker: no more doomed calls until it closes', async () => {
    h.mock({ graphhopper: () => new Response('refused', { status: 401 }) });
    await loops(loopsBody);
    expect(breakerFor('graphhopper').isBusy()).toBe(true);
    h.calls.length = 0;
    h.mock();
    const res = await loops({ ...loopsBody, targetMeters: 5200 });
    expect(res.status).toBe(200);
    expect(h.callsOf('graphhopper')).toHaveLength(0);
    expect(h.callsOf('ors').length).toBeGreaterThan(0);
  });

  it.each([401, 502])(
    'POST /route-home: GraphHopper answers %i, ORS gives the way home',
    async (status) => {
      h.mock({
        graphhopper: () => new Response('refused', { status }),
        ors: () => Response.json(loopBySeed[0]),
      });
      const res = await postJson('/route-home', { from: LONDON, to: TO }, ghEnv());
      expect(res.status).toBe(200);
      expect(RouteHomeResponseSchema.parse(await json(res)).coordinates.length).toBeGreaterThan(2);
      expect(h.callsOf('graphhopper')).toHaveLength(1);
      expect(h.callsOf('ors')).toHaveLength(1);
      const line = JSON.parse(h.logs.find((l) => l.includes('POST /route-home'))!);
      expect(line).toMatchObject({ router: 'ors', fallback: true, status: 200 });
    },
  );
});
