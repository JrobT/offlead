import { describe, expect, it } from 'vitest';
import { createRouters } from '../src/router';
import {
  GraphHopperRouter,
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

describe('overshoot calibration, one factor per router', () => {
  it('ORS: ratio 1.025 + 0.54 / km', () => {
    expect(orsOvershoot(1000)).toBeCloseTo(1.565, 3);
    expect(orsOvershoot(5000)).toBeCloseTo(1.133, 3);
    expect(orsOvershoot(1400)).toBeCloseTo(1.4107, 3);
  });

  it('GraphHopper has its own factor, unmeasured so far: none', () => {
    expect(graphHopperOvershoot(3000)).toBe(1);
    expect(graphHopperRequestLength(3000)).toBe(3000);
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
    ['FOOTWAY', 'path'],
    ['PATH', 'path'],
    ['TRACK', 'path'],
    ['BRIDLEWAY', 'path'],
    ['CYCLEWAY', 'path'],
    ['PEDESTRIAN', 'path'],
    ['STEPS', 'path'],
    ['MOTORWAY', 'road'],
    ['TRUNK', 'road'],
    ['PRIMARY', 'road'],
    ['SECONDARY', 'road'],
    ['TERTIARY', 'road'],
    ['RESIDENTIAL', 'road'],
    ['UNCLASSIFIED', 'road'],
    ['SERVICE', 'road'],
    ['LIVING_STREET', 'road'],
    ['PLATFORM', 'other'],
    ['CORRIDOR', 'other'],
    ['OTHER', 'other'],
    ['SOMETHING_NEW', 'other'],
    [null, 'other'],
    [7, 'other'],
  ])('GraphHopper road_class %s -> %s', (roadClass, kind) => {
    expect(graphHopperWayKind(roadClass)).toBe(kind);
  });

  it('GraphHopper: maps details and ignores malformed rows', () => {
    expect(
      mapGraphHopperWayKinds([
        [0, 3, 'FOOTWAY'],
        [3, 6, 'TRACK'],
        [6, 9, 'PRIMARY'],
        ['x', 2, 'PATH'],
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
