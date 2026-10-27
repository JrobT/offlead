import seed0 from './fixtures/ors-loop-seed-0.json';
import seed1 from './fixtures/ors-loop-seed-1.json';
import seed2 from './fixtures/ors-loop-seed-2.json';
import seed3 from './fixtures/ors-loop-seed-3.json';
import seed4 from './fixtures/ors-loop-seed-4.json';
import seed5 from './fixtures/ors-loop-seed-5.json';
import seed6 from './fixtures/ors-loop-seed-6.json';
import seed7 from './fixtures/ors-loop-seed-7.json';
import seed8 from './fixtures/ors-loop-seed-8.json';
import seed9 from './fixtures/ors-loop-seed-9.json';
import seed10 from './fixtures/ors-loop-seed-10.json';
import seed11 from './fixtures/ors-loop-seed-11.json';
import seed12 from './fixtures/ors-loop-seed-12.json';
import seed13 from './fixtures/ors-loop-seed-13.json';
import empty from './fixtures/ors-empty-route.json';
import rateLimited from './fixtures/ors-429.json';

/** Recorded-style ORS GeoJSON responses, one per seed (London start, ~3 km loops). */
export const loopBySeed: Record<number, unknown> = {
  0: seed0,
  1: seed1,
  2: seed2,
  3: seed3,
  4: seed4,
  5: seed5,
  6: seed6,
  7: seed7,
  8: seed8,
  9: seed9,
  10: seed10,
  11: seed11,
  12: seed12,
  13: seed13,
};
export const emptyRoute: unknown = empty;
export const rateLimitedBody: unknown = rateLimited;

type OrsFixture = {
  features: {
    geometry: { coordinates: number[][] };
    properties: { summary: { distance: number; duration: number } } & Record<string, unknown>;
  }[];
};

/** The ORS fixture for `seed`, with `extras.waytype` added: 20 vertices of path, then road. */
export function orsLoopWithWayTypes(seed: number): unknown {
  const fixture = structuredClone(loopBySeed[seed]) as OrsFixture;
  const feature = fixture.features[0]!;
  const last = feature.geometry.coordinates.length - 1;
  // 7 footway, 4 path, 3 street, 1 state road, 10 construction (other).
  feature.properties['extras'] = {
    waytype: {
      values: [
        [0, 10, 7],
        [10, 20, 4],
        [20, 30, 3],
        [30, last - 4, 1],
        [last - 4, last, 10],
      ],
    },
  };
  return fixture;
}

/**
 * A GraphHopper 11.1 `/route` round_trip response (points_encoded=false) built
 * from the same geometry as the ORS fixture. Note the **lower-case** road_class
 * values: that is what GraphHopper writes (pipeline/spikes/router-metrics.ts).
 */
export function graphHopperLoop(seed: number): unknown {
  // Seeds past the recorded ones (an oversampled GraphHopper pool reaches seed 19 and more)
  // reuse a recorded loop: the geometry is the same, the response is for that seed.
  const recorded = Object.keys(loopBySeed).length;
  const feature = ((loopBySeed[seed] ?? loopBySeed[seed % recorded]) as OrsFixture).features[0]!;
  const coordinates = feature.geometry.coordinates;
  const last = coordinates.length - 1;
  const lngs = coordinates.map((c) => c[0]!);
  const lats = coordinates.map((c) => c[1]!);
  return {
    hints: { 'visited_nodes.sum': 1200, 'visited_nodes.average': 1200 },
    info: {
      copyrights: ['GraphHopper', 'OpenStreetMap contributors'],
      took: 12,
      road_data_timestamp: '2026-10-20T00:00:00Z',
    },
    paths: [
      {
        distance: feature.properties.summary.distance,
        weight: 1893.4,
        time: feature.properties.summary.duration * 1000,
        transfers: 0,
        points_encoded: false,
        bbox: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
        points: {
          type: 'LineString',
          coordinates: coordinates.map(([lng, lat]) => [lng, lat]),
        },
        instructions: [],
        legs: [],
        details: {
          road_class: [
            [0, 10, 'footway'],
            [10, 20, 'path'],
            [20, 30, 'residential'],
            [30, last - 4, 'primary'],
            [last - 4, last, 'platform'],
          ],
          road_environment: [[0, last, 'road']],
        },
        ascend: 0,
        descend: 0,
        snapped_waypoints: {
          type: 'LineString',
          coordinates: [coordinates[0], coordinates[last]],
        },
      },
    ],
  };
}

/** A GraphHopper response with no usable path (a path of one point). */
export const graphHopperEmpty: unknown = {
  paths: [{ distance: 0, time: 0, points: { type: 'LineString', coordinates: [[0, 0]] } }],
};

export const postcodesSw40aa: unknown = {
  status: 200,
  result: {
    postcode: 'SW4 0AA',
    latitude: 51.46174,
    longitude: -0.13853,
    country: 'England',
    admin_district: 'Lambeth',
  },
};
export const postcodesNotFound: unknown = { status: 404, error: 'Postcode not found' };
export const postcodesTerminated: unknown = {
  status: 200,
  result: { postcode: 'SW4 9ZZ', latitude: null, longitude: null },
};
