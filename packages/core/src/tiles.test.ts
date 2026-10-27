import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Line } from './geo';
import { distanceMeters, greenShare, prepareAreas } from './geometry';
import {
  bboxAround,
  bboxOfLines,
  decodeTileLayers,
  fetchTileUrlTemplate,
  greenPolygonsFromTile,
  lngLatToTile,
  loadGreenPolygons,
  TileLoadError,
  tilesForBbox,
  tileUrl,
  type FetchLike,
  type GreenFeature,
  type TileId,
} from './tiles';

const FIXTURES = new URL('../test-fixtures/', import.meta.url);
const CLAPHAM: TileId = { z: 14, x: 8185, y: 5451 };
const HEATH_SOUTH: TileId = { z: 14, x: 8184, y: 5444 };
const HEATH_NORTH: TileId = { z: 14, x: 8184, y: 5443 };

function fixture(tile: TileId): Uint8Array {
  return gunzipSync(readFileSync(new URL(`${tile.z}-${tile.x}-${tile.y}.pbf.gz`, FIXTURES)));
}

/** Rough area of a polygon feature in m² (outer rings minus holes). */
function areaM2(feature: GreenFeature): number {
  const polys =
    feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;
  const kx = 111_195 * Math.cos((51.5 * Math.PI) / 180);
  const ring = (r: number[][]) => {
    let a = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      a += r[j]![0]! * kx * (r[i]![1]! * 111_195) - r[i]![0]! * kx * (r[j]![1]! * 111_195);
    }
    return Math.abs(a / 2);
  };
  return polys.reduce(
    (sum, p) => sum + ring(p[0]!) - p.slice(1).reduce((h, r) => h + ring(r), 0),
    0,
  );
}

/** Brute-force reference: sample every ~1 m against all polygons. */
function sampledShare(line: Line, polygons: GreenFeature[]): number {
  let total = 0;
  let inside = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const len = distanceMeters(a, b);
    const n = Math.max(1, Math.ceil(len));
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n;
      const p = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      total += len / n;
      if (polygons.some((poly) => booleanPointInPolygon(p, poly))) inside += len / n;
    }
  }
  return inside / total;
}

describe('tile maths', () => {
  it('finds the z14 tile for Clapham Common and Hampstead Heath', () => {
    expect(lngLatToTile(-0.147, 51.46, 14)).toEqual(CLAPHAM);
    expect(lngLatToTile(-0.164, 51.563, 14)).toEqual(HEATH_SOUTH);
  });

  it('lists every tile intersecting a box', () => {
    const box = bboxAround({ lat: 51.46, lng: -0.147 }, 2000);
    const tiles = tilesForBbox(box);
    expect(tiles.length).toBeGreaterThanOrEqual(9);
    expect(tiles).toContainEqual(CLAPHAM);
    const xs = new Set(tiles.map((t) => t.x));
    const ys = new Set(tiles.map((t) => t.y));
    expect(tiles.length).toBe(xs.size * ys.size);
  });

  it('builds a box around lines with a margin', () => {
    const line: Line = [
      [-0.15, 51.46],
      [-0.14, 51.47],
    ];
    const [minLng, minLat, maxLng, maxLat] = bboxOfLines([line], 100);
    expect(minLng).toBeLessThan(-0.15);
    expect(maxLat).toBeGreaterThan(51.47);
    expect(distanceMeters([minLng, minLat], [minLng, 51.46])).toBeCloseTo(100, 0);
    expect(maxLng).toBeGreaterThan(-0.14);
    expect(() => bboxOfLines([])).toThrow(RangeError);
  });

  it('fills a tile URL template', () => {
    expect(tileUrl('https://t.example/v1/{z}/{x}/{y}.pbf', CLAPHAM)).toBe(
      'https://t.example/v1/14/8185/5451.pbf',
    );
  });
});

describe('decoding real OpenFreeMap tiles', () => {
  it('decodes Clapham Common from a saved z14 tile', () => {
    const polygons = greenPolygonsFromTile(fixture(CLAPHAM), CLAPHAM);
    expect(polygons.length).toBeGreaterThan(20);
    for (const p of polygons) {
      expect(['Polygon', 'MultiPolygon']).toContain(p.geometry.type);
      expect(p.properties.tile).toBe('14/8185/5451');
    }
    // leisure=park lives in landcover (class grass, subclass park).
    const parks = polygons.filter((p) => p.properties.subclass === 'park');
    expect(parks.length).toBeGreaterThan(0);
    const common = parks.reduce((a, b) => (areaM2(a) > areaM2(b) ? a : b));
    // Clapham Common is ~89 ha, less its roads and the part in the next tile.
    expect(areaM2(common) / 10_000).toBeGreaterThan(40);
    expect(areaM2(common) / 10_000).toBeLessThan(100);
    // Only wood and grass from landcover.
    expect(new Set(polygons.map((p) => p.properties.class))).toEqual(new Set(['grass', 'wood']));
  });

  it('decodes park-layer polygons (nature reserves) as well as landcover', () => {
    const polygons = greenPolygonsFromTile(fixture(HEATH_SOUTH), HEATH_SOUTH);
    const parkLayer = polygons.filter((p) => p.properties.layer === 'park');
    expect(parkLayer.length).toBeGreaterThan(0);
    expect(parkLayer[0]!.properties.name).toBe('Belsize Wood Nature Reserve');
    const heath = polygons
      .filter((p) => p.properties.subclass === 'park')
      .reduce((a, b) => (areaM2(a) > areaM2(b) ? a : b));
    expect(areaM2(heath) / 10_000).toBeGreaterThan(50);
    // Real polygons with holes (woods with clearings).
    expect(
      polygons.some((p) => p.geometry.type === 'Polygon' && p.geometry.coordinates.length > 1),
    ).toBe(true);
  });

  it('decodes other layers on request (roads and paths for the spike)', () => {
    const { transportation } = decodeTileLayers(fixture(CLAPHAM), CLAPHAM, ['transportation']);
    expect(transportation!.some((f) => f.geometry.type === 'LineString')).toBe(true);
    expect(transportation!.some((f) => f.properties?.class === 'path')).toBe(true);
  });

  it('refuses gzip-compressed data with a clear error', () => {
    const gz = readFileSync(new URL('14-8185-5451.pbf.gz', FIXTURES));
    expect(() => greenPolygonsFromTile(gz, CLAPHAM)).toThrow(TileLoadError);
  });

  it('scores a real walk across Clapham Common as mostly green, and a street walk as not', () => {
    const polygons = greenPolygonsFromTile(fixture(CLAPHAM), CLAPHAM);
    const prepared = prepareAreas(polygons);
    const acrossCommon: Line = [
      [-0.152, 51.46],
      [-0.144, 51.46],
    ];
    const share = greenShare(acrossCommon, prepared);
    expect(share).toBeGreaterThan(0.8);
    expect(share).toBeCloseTo(sampledShare(acrossCommon, polygons), 2);
    // Along the terraces north of the common.
    const street: Line = [
      [-0.154, 51.464],
      [-0.137, 51.464],
    ];
    expect(greenShare(street, prepared)).toBeLessThan(0.15);
  });

  it('measures a line across two overlapping tiles without double counting', () => {
    // The Heath is cut at the 5443/5444 tile edge; both tiles carry a buffer,
    // so their polygons overlap along the seam.
    const polygons = [
      ...greenPolygonsFromTile(fixture(HEATH_SOUTH), HEATH_SOUTH),
      ...greenPolygonsFromTile(fixture(HEATH_NORTH), HEATH_NORTH),
    ];
    const line: Line = [
      [-0.168, 51.557],
      [-0.163, 51.5634],
      [-0.158, 51.566],
      [-0.165, 51.569],
    ];
    const share = greenShare(line, prepareAreas(polygons));
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeCloseTo(sampledShare(line, polygons), 2);
    expect(greenShare(line, prepareAreas([...polygons, ...polygons]))).toBeCloseTo(share, 9);
  });
});

describe('loadGreenPolygons', () => {
  const template = 'https://tiles.example/planet/20990101/{z}/{x}/{y}.pbf';

  function fakeFetch(requested: string[]): FetchLike {
    return async (url) => {
      requested.push(url);
      if (url === 'https://tiles.example/planet') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ tiles: [template] }),
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }
      const match = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url);
      const tile = match ? { z: +match[1]!, x: +match[2]!, y: +match[3]! } : null;
      const known = [CLAPHAM, HEATH_SOUTH, HEATH_NORTH].some(
        (t) => tile && t.x === tile.x && t.y === tile.y,
      );
      if (!tile || !known) {
        return {
          ok: false,
          status: 404,
          json: async () => ({}),
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }
      const bytes = fixture(tile);
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
        arrayBuffer: async () => bytes.slice().buffer,
      };
    };
  }

  it('reads the URL template from TileJSON and decodes the covering tiles', async () => {
    const requested: string[] = [];
    // A small box on the Heath that straddles the 5443/5444 seam.
    const box = bboxAround({ lat: 51.5634, lng: -0.165 }, 300);
    const { polygons, failed } = await loadGreenPolygons(box, {
      fetch: fakeFetch(requested),
      tileJsonUrl: 'https://tiles.example/planet',
    });
    expect(requested[0]).toBe('https://tiles.example/planet');
    expect(requested.slice(1).sort()).toEqual([
      'https://tiles.example/planet/20990101/14/8184/5443.pbf',
      'https://tiles.example/planet/20990101/14/8184/5444.pbf',
    ]);
    expect(failed).toEqual([]);
    expect(new Set(polygons.map((p) => p.properties.tile))).toEqual(
      new Set(['14/8184/5443', '14/8184/5444']),
    );
  });

  it('returns per-tile failures instead of throwing', async () => {
    const requested: string[] = [];
    // Clapham's tile plus its neighbours, which the fake server doesn't have.
    const box = bboxAround({ lat: 51.46, lng: -0.147 }, 1200);
    const { polygons, failed } = await loadGreenPolygons(box, {
      fetch: fakeFetch(requested),
      urlTemplate: template,
    });
    expect(requested.every((u) => u.startsWith('https://tiles.example/planet/20990101/'))).toBe(
      true,
    );
    expect(polygons.length).toBeGreaterThan(0);
    expect(failed.length).toBe(requested.length - 1);
    expect(failed[0]).toMatchObject({ status: 404 });
  });

  it('throws TileLoadError when TileJSON is unavailable', async () => {
    const down: FetchLike = async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await expect(fetchTileUrlTemplate(down)).rejects.toBeInstanceOf(TileLoadError);
    await expect(
      loadGreenPolygons(bboxAround({ lat: 51.46, lng: -0.147 }, 100), { fetch: down }),
    ).rejects.toThrow('TileJSON request failed');
  });

  it('rejects a TileJSON with no template', async () => {
    const odd: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tiles: [] }),
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await expect(fetchTileUrlTemplate(odd)).rejects.toThrow('no tile URL template');
  });
});
