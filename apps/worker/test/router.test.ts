import { describe, expect, it } from 'vitest';
import { createRouters } from '../src/router';
import {
  GRAPHHOPPER_REQUEST_MODEL,
  GraphHopperRouter,
  graphHopperHeading,
  graphHopperOvershoot,
  graphHopperRequestLength,
  graphHopperWayKind,
  mapGraphHopperWayKinds,
} from '../src/router/graphhopper';
import { OrsRouter, mapOrsWayKinds, orsOvershoot, orsWayKind } from '../src/router/ors';
import { mergeWayKinds } from '../src/router/types';
import { GH_URL, LONDON, SECRET, ghEnv, testEnv, useHarness } from './helpers';
import { graphHopperLoop } from './fixtures';

const h = useHarness();

describe('createRouters', () => {
  it('puts GraphHopper first when configured, ORS second', () => {
    expect(createRouters(ghEnv()).map((r) => r.id)).toEqual(['graphhopper', 'ors']);
  });

  it('is ORS only without GRAPHHOPPER_URL, GraphHopper only without a key, empty with neither', () => {
    expect(createRouters(testEnv()).map((r) => r.id)).toEqual(['ors']);
    expect(createRouters(ghEnv({ ORS_API_KEY: undefined })).map((r) => r.id)).toEqual([
      'graphhopper',
    ]);
    expect(createRouters(testEnv({ ORS_API_KEY: undefined }))).toEqual([]);
  });
});

describe('createRouters: upstream URLs', () => {
  it('refuses a GRAPHHOPPER_URL that is plain http to a real host, or not http(s) at all', () => {
    for (const url of [
      'http://gh.example.com',
      'ftp://gh.example.com',
      'gh.example.com',
      'javascript:1',
    ]) {
      expect(
        createRouters(ghEnv({ GRAPHHOPPER_URL: url })).map((r) => r.id),
        url,
      ).toEqual(['ors']);
    }
    expect(h.logs.filter((l) => l.includes('graphhopper_url_refused'))).toHaveLength(4);
    expect(h.logs.join('\n')).not.toContain('example.com');
  });

  it('accepts https, and http on localhost', () => {
    for (const url of [
      'https://gh.example.com',
      'http://localhost:8990',
      'http://127.0.0.1:8990',
      'http://[::1]:8990',
    ]) {
      expect(
        createRouters(ghEnv({ GRAPHHOPPER_URL: url })).map((r) => r.id),
        url,
      ).toEqual(['graphhopper', 'ors']);
    }
  });

  it('uses ORS_URL only outside production, and only when it is https or localhost', async () => {
    const hit = async (env: Parameters<typeof createRouters>[0]) => {
      h.calls.length = 0;
      const router = createRouters(env)[0]!;
      h.mock({ ors: () => Response.json({ features: [] }) });
      await router.loop(LONDON, 3000, 0);
      // The mock classifies by host: heigit is ORS, anything else would show as "graphhopper".
      return h.calls[0]!.url;
    };
    expect(await hit(testEnv())).toContain('api.heigit.org');
    expect(await hit(testEnv({ ORS_URL: 'http://127.0.0.1:18793/ors' }))).toBe(
      'http://127.0.0.1:18793/ors',
    );
    expect(await hit(testEnv({ ORS_URL: 'https://ors.example.com/v2' }))).toBe(
      'https://ors.example.com/v2',
    );
    expect(await hit(testEnv({ ORS_URL: 'http://ors.example.com/v2' }))).toContain(
      'api.heigit.org',
    );
    // Production ignores overrides, whatever they are.
    expect(
      await hit(testEnv({ ORS_URL: 'https://ors.example.com/v2', ENVIRONMENT: 'production' })),
    ).toContain('api.heigit.org');
  });
});

describe('GraphHopper profiles and custom model', () => {
  it('loops use foot_green_tuned, configurable', async () => {
    const router = new GraphHopperRouter({ url: GH_URL });
    h.mock({ graphhopper: () => Response.json(graphHopperLoop(0)) });
    await router.loop(LONDON, 3000, 0);
    const [loop] = h.callsOf('graphhopper');
    expect(loop!.body.profile).toBe('foot_green_tuned');
    h.calls.length = 0;
    const custom = new GraphHopperRouter({ url: GH_URL, profile: 'a' });
    await custom.loop(LONDON, 3000, 0);
    expect(h.callsOf('graphhopper').map((c) => c.body.profile)).toEqual(['a']);
  });

  it('sends only the ferry rule as a custom model unless asked, and only details the graph has', async () => {
    h.mock({ graphhopper: () => Response.json(graphHopperLoop(0)) });
    await new GraphHopperRouter({ url: GH_URL }).loop(LONDON, 3000, 0);
    const [plain] = h.callsOf('graphhopper');
    expect(plain!.body.custom_model).toEqual(GRAPHHOPPER_REQUEST_MODEL);
    // offlead_livestock is set by the Offlead import (T39), and GraphHopper answers 400 for a
    // detail the graph does not have, so it is asked for only with loop options on.
    expect(plain!.body.details).toEqual(['road_class', 'road_environment']);
    h.calls.length = 0;
    await new GraphHopperRouter({ url: GH_URL, loopOptions: true }).loop(LONDON, 3000, 0);
    expect(h.callsOf('graphhopper')[0]!.body.details).toEqual([
      'road_class',
      'road_environment',
      'offlead_livestock',
    ]);
    h.calls.length = 0;
    await new GraphHopperRouter({ url: GH_URL, sendCustomModel: true }).loop(LONDON, 3000, 0);
    // Only the ferry rule and the delta: the profile on the server has the rest.
    expect(h.callsOf('graphhopper')[0]!.body.custom_model.priority).toHaveLength(3);
  });

  it('reads a full GraphHopper 11.1 response (bbox, snapped_waypoints, legs, ...)', async () => {
    h.mock({ graphhopper: () => Response.json(graphHopperLoop(3)) });
    const loop = await new GraphHopperRouter({ url: GH_URL }).loop(LONDON, 3000, 3);
    expect(loop!.seed).toBe(3);
    expect(loop!.wayKinds).toEqual([
      [0, 20, 'path'],
      [20, 44, 'road'],
      [44, 48, 'other'],
    ]);
  });
});

describe('overshoot calibration, one factor per router', () => {
  it('ORS: ratio 1.025 + 0.54 / km', () => {
    expect(orsOvershoot(1000)).toBeCloseTo(1.565, 3);
    expect(orsOvershoot(5000)).toBeCloseTo(1.133, 3);
    expect(orsOvershoot(1400)).toBeCloseTo(1.4107, 3);
  });

  it('GraphHopper: a flat 4/3 (round_trip.points 4, tuned profile, measured after spur trimming), not ORS\u2019s', () => {
    expect(graphHopperOvershoot()).toBeCloseTo(4 / 3, 6);
    expect(graphHopperRequestLength(1000)).toBe(750);
    expect(graphHopperRequestLength(1080)).toBe(810);
    expect(graphHopperRequestLength(1440)).toBe(1080);
    expect(graphHopperRequestLength(2880)).toBe(2160);
    expect(graphHopperRequestLength(4320)).toBe(3240);
    expect(graphHopperRequestLength(3000)).toBe(2250);
    expect(graphHopperOvershoot()).not.toBeCloseTo(orsOvershoot(3000), 1);
    // ORS shrinks its factor with length; GraphHopper's does not: the two must not be mixed up.
    expect(orsOvershoot(1000)).toBeGreaterThan(orsOvershoot(5000));
  });

  it('GraphHopper: asks for three quarters of the target at every length, so a longer target is a longer request', () => {
    let previous = 0;
    for (let target = 500; target <= 12_000; target += 250) {
      const length = graphHopperRequestLength(target);
      expect(length / target).toBeCloseTo(0.75, 2);
      expect(length).toBeGreaterThan(previous);
      previous = length;
    }
  });
});

describe('GraphHopper round-trip request shape', () => {
  const loopBody = async (seed: number, target = 3000, config = {}) => {
    h.calls.length = 0;
    h.mock({ graphhopper: () => Response.json(graphHopperLoop(0)) });
    await new GraphHopperRouter({ url: GH_URL, ...config }).loop(LONDON, target, seed);
    return h.callsOf('graphhopper')[0]!.body;
  };

  it('asks for four points, the seed, and a heading of seed x 137.5 degrees mod 360', async () => {
    for (const [seed, heading] of [
      [0, 0],
      [1, 138], // 137.5 rounds up
      [2, 275],
      [3, 53], // 412.5 mod 360 = 52.5
      [8, 20], // 1100 mod 360 = 20
    ] as const) {
      const body = await loopBody(seed);
      expect(body['round_trip.points'], `seed ${seed}`).toBe(4);
      expect(body['round_trip.seed']).toBe(seed);
      expect(body.headings, `seed ${seed}`).toEqual([heading]);
    }
  });

  it('keeps every heading in GraphHopper\u2019s range [0, 360), whole degrees', () => {
    const seen = new Set<number>();
    for (let seed = 0; seed < 2000; seed++) {
      const heading = graphHopperHeading(seed);
      expect(Number.isInteger(heading)).toBe(true);
      expect(heading).toBeGreaterThanOrEqual(0);
      expect(heading).toBeLessThan(360);
      seen.add(heading);
    }
    // The first eight seeds (a normal request) all start in different directions.
    expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map(graphHopperHeading)).size).toBe(8);
    expect(seen.size).toBeGreaterThan(100);
  });

  it('sends the target divided by the router\u2019s own factor, as a whole number', async () => {
    expect((await loopBody(0, 2880))['round_trip.distance']).toBe(2160);
    expect((await loopBody(0, 4320))['round_trip.distance']).toBe(3240);
    expect((await loopBody(0, 1400))['round_trip.distance']).toBe(1050);
    expect((await loopBody(0, 1001))['round_trip.distance']).toBe(751); // 750.75, rounded
  });

  it('sends only the ferry rule as a custom model by default, and no ORS-style options', async () => {
    const body = await loopBody(0);
    expect(body.custom_model).toEqual({
      priority: [{ if: 'road_environment == FERRY', multiply_by: '0' }],
    });
    expect(body).not.toHaveProperty('options');
    expect(body).not.toHaveProperty('heading');
  });

  it('with sendCustomModel, sends the ferry rule and the two-rule delta, nothing else of the model', async () => {
    const body = await loopBody(0, 3000, { sendCustomModel: true });
    expect(Object.keys(body.custom_model)).toEqual(['priority']);
    expect(body.custom_model.priority).toHaveLength(3);
    // Same request otherwise.
    expect(body.profile).toBe('foot_green_tuned');
    expect(body['round_trip.points']).toBe(4);
  });
});

describe('way kinds', () => {
  it('ORS waytype: 1-3 road, 4-8 path, others other', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(orsWayKind)).toEqual([
      'other',
      'road',
      'road',
      'road',
      'path',
      'path',
      'path',
      'path',
      'path',
      'other',
      'other',
      'other',
    ]);
  });

  it('merges neighbouring ranges of one kind, sorts, and drops empty ranges', () => {
    expect(
      mergeWayKinds([
        [10, 20, 'road'],
        [0, 5, 'path'],
        [5, 10, 'path'],
        [20, 20, 'other'],
        [20, 30, 'road'],
      ]),
    ).toEqual([
      [0, 10, 'path'],
      [10, 30, 'road'],
    ]);
    // A gap is kept: not-covered stretches are not invented.
    expect(
      mergeWayKinds([
        [0, 5, 'path'],
        [6, 9, 'path'],
      ]),
    ).toEqual([
      [0, 5, 'path'],
      [6, 9, 'path'],
    ]);
  });

  it('ORS: ignores malformed value rows', () => {
    expect(mapOrsWayKinds([[0, 4, 7], [4], [4, 8, 2]])).toEqual([
      [0, 4, 'path'],
      [4, 8, 'road'],
    ]);
  });

  it.each([
    ['footway', 'path'],
    ['path', 'path'],
    ['track', 'path'],
    ['bridleway', 'path'],
    ['cycleway', 'path'],
    ['pedestrian', 'path'],
    ['steps', 'path'],
    ['motorway', 'road'],
    ['trunk', 'road'],
    ['primary', 'road'],
    ['secondary', 'road'],
    ['tertiary', 'road'],
    ['residential', 'road'],
    ['unclassified', 'road'],
    ['service', 'road'],
    ['living_street', 'road'],
    ['platform', 'other'],
    ['corridor', 'other'],
    ['other', 'other'],
    ['something_new', 'other'],
    [null, 'other'],
    [7, 'other'],
    // GraphHopper writes lower case; upper case and mixed case (older versions, other tools) work too.
    ['FOOTWAY', 'path'],
    ['Residential', 'road'],
    ['PRIMARY', 'road'],
    ['primary_link', 'road'],
    ['TRACK', 'path'],
    ['PLATFORM', 'other'],
  ])('GraphHopper road_class %s -> %s', (roadClass, kind) => {
    expect(graphHopperWayKind(roadClass)).toBe(kind);
  });

  it('GraphHopper: maps details and ignores malformed rows', () => {
    expect(
      mapGraphHopperWayKinds([
        [0, 3, 'footway'],
        [3, 6, 'track'],
        [6, 9, 'primary'],
        ['x', 2, 'path'],
        [9, 12, null],
      ]),
    ).toEqual([
      [0, 6, 'path'],
      [6, 9, 'road'],
      [9, 12, 'other'],
    ]);
  });
});

describe('router adapters', () => {
  it('GraphHopper: accepts a bare coordinate array as well as GeoJSON points, and drops elevation', async () => {
    const response = graphHopperLoop(2) as {
      paths: { points: { coordinates: number[][] } | number[][] }[];
    };
    const geo = response.paths[0]!.points as { coordinates: number[][] };
    response.paths[0]!.points = geo.coordinates.map(([lng, lat]) => [lng!, lat!, 11.2]);
    h.mock({ graphhopper: () => Response.json(response) });
    const router = new GraphHopperRouter({ url: `${GH_URL}/` });
    const loop = await router.loop(LONDON, 3000, 2);
    expect(loop!.coordinates[0]).toHaveLength(2);
    expect(loop!.coordinates).toHaveLength(49);
    // A trailing slash on the configured URL does not double up.
    expect(h.callsOf('graphhopper')[0]!.url).toBe(`${GH_URL}/route`);
  });

  it('GraphHopper: a result without road_class details has no wayKinds', async () => {
    const response = graphHopperLoop(2) as { paths: { details?: unknown }[] };
    delete response.paths[0]!.details;
    h.mock({ graphhopper: () => Response.json(response) });
    const loop = await new GraphHopperRouter({ url: GH_URL }).loop(LONDON, 3000, 2);
    expect(loop).not.toBeNull();
    expect(loop).not.toHaveProperty('wayKinds');
  });

  it('GraphHopper: an unusable body is an empty result, not an error', async () => {
    h.mock({ graphhopper: () => Response.json({ message: 'Cannot find point 0' }) });
    expect(await new GraphHopperRouter({ url: GH_URL }).loop(LONDON, 3000, 0)).toBeNull();
  });

  it('ORS: the same router class serves loops and directions with the key', async () => {
    const router = new OrsRouter(SECRET);
    const loop = await router.loop(LONDON, 3000, 0);
    expect(loop!.seed).toBe(0);
    expect(h.callsOf('ors')[0]!.headers.get('Authorization')).toBe(SECRET);
  });
});
