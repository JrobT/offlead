import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { MultiPolygon, Polygon } from 'geojson';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Line } from './geo';
import { distanceMeters, greenShare, prepareAreas } from './geometry';
import { sampledGreenShare } from './test-helpers';
import {
  bboxAround,
  bboxOfLines,
  clearTileCaches,
  decodeTileLayers,
  fetchTileUrlTemplate,
  GREEN_ALLOWLIST,
  greenPolygonsFromTile,
  isGreen,
  lngLatToTile,
  loadGreenPolygons,
  loadTiles,
  TileLoadError,
  tilesForBbox,
  tileUrl,
  type FetchLike,
  type FetchResponseLike,
  type TileId,
} from './tiles';

const FIXTURES = new URL('../test-fixtures/', import.meta.url);
const CLAPHAM: TileId = { z: 14, x: 8185, y: 5451 };
const HEATH_SOUTH: TileId = { z: 14, x: 8184, y: 5444 };
const HEATH_NORTH: TileId = { z: 14, x: 8184, y: 5443 };
const GREENWICH: TileId = { z: 14, x: 8191, y: 5450 };
const SAVED = [CLAPHAM, HEATH_SOUTH, HEATH_NORTH, GREENWICH];

function gzipped(tile: TileId): Uint8Array {
  return readFileSync(new URL(`${tile.z}-${tile.x}-${tile.y}.pbf.gz`, FIXTURES));
}

function fixture(tile: TileId): Uint8Array {
  return gunzipSync(gzipped(tile));
}

/** Loops routed on real streets and paths by the spike generator. */
const LOOPS = JSON.parse(readFileSync(new URL('loops.json', FIXTURES), 'utf8')) as Record<
  'greenwichStreets' | 'claphamCommon',
  { coordinates: Line }
>;

/** Rough area of a polygon feature in m² (outer rings minus holes). */
function areaM2(feature: { geometry: Polygon | MultiPolygon }): number {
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

const exact = { edgeToleranceMeters: 0 };

beforeEach(() => clearTileCaches());

describe('tile maths', () => {
  it('finds the z14 tile for Clapham Common, Hampstead Heath and Greenwich', () => {
    expect(lngLatToTile(-0.147, 51.46, 14)).toEqual(CLAPHAM);
    expect(lngLatToTile(-0.164, 51.563, 14)).toEqual(HEATH_SOUTH);
    expect(lngLatToTile(-0.009, 51.4805, 14)).toEqual(GREENWICH);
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

describe('what counts as green', () => {
  it('is pinned to an allowlist', () => {
    // Changing this changes every green share: update the README and re-run the spike.
    expect(GREEN_ALLOWLIST).toEqual({
      park: ['nature_reserve'],
      landcover: [
        'park',
        'grass',
        'grassland',
        'meadow',
        'recreation_ground',
        'village_green',
        'scrub',
        'heath',
        'wood',
        'forest',
      ],
    });
  });

  it('keeps public green and drops designations, private and restricted land', () => {
    for (const cls of [
      'world_heritage_convention',
      'historic',
      'protected_area',
      'national_park',
      'Conservation_Area',
      'Site of Special Scientific Interest',
    ]) {
      expect(isGreen('park', { class: cls })).toBe(false);
    }
    expect(isGreen('park', { class: 'nature_reserve' })).toBe(true);
    for (const subclass of ['garden', 'allotments', 'golf_course', 'flowerbed', 'cemetery']) {
      expect(isGreen('landcover', { class: 'grass', subclass })).toBe(false);
    }
    expect(isGreen('landcover', { class: 'grass', subclass: 'park' })).toBe(true);
    expect(isGreen('landcover', { class: 'wood', subclass: 'forest' })).toBe(true);
    expect(isGreen('landcover', { class: 'grass' })).toBe(false);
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
    // Only allowlisted subclasses; the tile's 139 private gardens are out.
    const allowed: readonly string[] = GREEN_ALLOWLIST.landcover;
    expect(polygons.every((p) => allowed.includes(p.properties.subclass ?? ''))).toBe(true);
    const raw = decodeTileLayers(fixture(CLAPHAM), CLAPHAM, ['landcover']).landcover!;
    expect(raw.filter((f) => f.properties?.subclass === 'garden').length).toBeGreaterThan(100);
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

  it('refuses gzip-compressed data in the sync decoder with a clear error', () => {
    expect(() => greenPolygonsFromTile(gzipped(CLAPHAM), CLAPHAM)).toThrow(TileLoadError);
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
    expect(greenShare(acrossCommon, prepared, exact)).toBeCloseTo(
      sampledGreenShare(acrossCommon, polygons, { step: 0.1 }),
      3,
    );
    // Along the terraces north of the common.
    const street: Line = [
      [-0.154, 51.464],
      [-0.137, 51.464],
    ];
    expect(greenShare(street, prepared)).toBeLessThan(0.15);
  });

  it('matches brute force to 3 decimals on a routed loop in and out of Clapham Common', () => {
    const polygons = greenPolygonsFromTile(fixture(CLAPHAM), CLAPHAM);
    const prepared = prepareAreas(polygons);
    const loop = LOOPS.claphamCommon.coordinates;
    const strict = greenShare(loop, prepared, exact);
    expect(strict).toBeGreaterThan(0.1);
    expect(strict).toBeLessThan(0.9);
    expect(strict).toBeCloseTo(sampledGreenShare(loop, polygons, { step: 0.1 }), 3);
    // With the 4 m edge tolerance (classified in ~1 m steps): 2 decimals.
    expect(greenShare(loop, prepared)).toBeCloseTo(
      sampledGreenShare(loop, polygons, { step: 0.25, tolerance: 4 }),
      2,
    );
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
    const share = greenShare(line, prepareAreas(polygons), exact);
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeCloseTo(sampledGreenShare(line, polygons, { step: 0.1 }), 3);
    expect(greenShare(line, prepareAreas([...polygons, ...polygons]), exact)).toBeCloseTo(share, 9);
  });

  describe('Greenwich: a World Heritage Site is not a park', () => {
    const loop = LOOPS.greenwichStreets.coordinates;

    it('the park layer has a Maritime Greenwich polygon that covers town streets', () => {
      const { park = [] } = decodeTileLayers(fixture(GREENWICH), GREENWICH, ['park']);
      const whs = park.find(
        (f) => f.properties?.class === 'world_heritage_convention' && f.geometry.type !== 'Point',
      );
      expect(whs?.properties?.name).toBe('Maritime Greenwich');
      // The old deny-list counted this; it covers a good part of a street-only loop.
      const area = whs!.geometry as Polygon | MultiPolygon;
      expect(greenShare(loop, [area], exact)).toBeGreaterThan(0.25);
    });

    it('scores a street-only loop inside the World Heritage Site as ≈ 0 green', () => {
      const polygons = greenPolygonsFromTile(fixture(GREENWICH), GREENWICH);
      expect(
        polygons.filter((p) => p.properties.layer === 'park').map((p) => p.properties.class),
      ).toEqual(expect.arrayContaining(['nature_reserve']));
      expect(
        polygons.every(
          (p) => p.properties.layer !== 'park' || p.properties.class === 'nature_reserve',
        ),
      ).toBe(true);
      expect(greenShare(loop, prepareAreas(polygons))).toBeLessThan(0.05);
    });
  });
});

describe('loadGreenPolygons', () => {
  const template = 'https://tiles.example/planet/20990101/{z}/{x}/{y}.pbf';
  const tileJsonUrl = 'https://tiles.example/planet';

  function respond(status: number, bytes: Uint8Array = new Uint8Array(0), json: unknown = {}) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => json,
      arrayBuffer: async () => bytes.slice().buffer,
    } satisfies FetchResponseLike;
  }

  /** Serves the saved tiles; `gzip` sends them compressed; `hang` tiles never answer. */
  function fakeFetch(requested: string[], { gzip = false, hang = [] as TileId[] } = {}): FetchLike {
    return async (url, init) => {
      requested.push(url);
      if (url === tileJsonUrl) return respond(200, undefined, { tiles: [template] });
      const match = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url);
      const tile = match ? { z: +match[1]!, x: +match[2]!, y: +match[3]! } : null;
      if (tile && hang.some((t) => t.x === tile.x && t.y === tile.y)) {
        expect(init?.signal).toBeDefined();
        return new Promise<FetchResponseLike>(() => {});
      }
      const known = SAVED.find((t) => tile && t.x === tile.x && t.y === tile.y);
      if (!known) return respond(404);
      return respond(200, gzip ? gzipped(known) : fixture(known));
    };
  }

  it('reads the URL template from TileJSON and decodes the covering tiles', async () => {
    const requested: string[] = [];
    // A small box on the Heath that straddles the 5443/5444 seam.
    const box = bboxAround({ lat: 51.5634, lng: -0.165 }, 300);
    const result = await loadGreenPolygons(box, { fetch: fakeFetch(requested), tileJsonUrl });
    expect(requested[0]).toBe(tileJsonUrl);
    expect(requested.slice(1).sort()).toEqual([
      'https://tiles.example/planet/20990101/14/8184/5443.pbf',
      'https://tiles.example/planet/20990101/14/8184/5444.pbf',
    ]);
    expect(result.failed).toEqual([]);
    expect(result).toMatchObject({ tileCount: 2, coverage: 1 });
    expect(new Set(result.polygons.map((p) => p.properties.tile))).toEqual(
      new Set(['14/8184/5443', '14/8184/5444']),
    );
  });

  it('caches the TileJSON for the session and decoded tiles in an LRU', async () => {
    const requested: string[] = [];
    const box = bboxAround({ lat: 51.5634, lng: -0.165 }, 300);
    const fetch = fakeFetch(requested);
    const first = await loadGreenPolygons(box, { fetch, tileJsonUrl });
    const second = await loadGreenPolygons(box, { fetch, tileJsonUrl });
    // One TileJSON and two tiles in total: the shuffle refetched nothing.
    expect(requested).toHaveLength(3);
    expect(second.polygons).toEqual(first.polygons);
    // With the cache off, it fetches again.
    await loadGreenPolygons(box, { fetch, tileJsonUrl, cache: false });
    expect(requested).toHaveLength(6);
  });

  it('decompresses gzip tiles itself (DecompressionStream)', async () => {
    const requested: string[] = [];
    const box = bboxAround({ lat: 51.46, lng: -0.147 }, 100);
    const { polygons, failed } = await loadGreenPolygons(box, {
      fetch: fakeFetch(requested, { gzip: true }),
      urlTemplate: template,
    });
    expect(failed).toEqual([]);
    expect(polygons).toEqual(greenPolygonsFromTile(fixture(CLAPHAM), CLAPHAM));
    const raw = await loadTiles(box, {
      fetch: fakeFetch([], { gzip: true }),
      urlTemplate: template,
    });
    expect(raw.tiles[0]!.data).toEqual(new Uint8Array(fixture(CLAPHAM)));
  });

  it('returns per-tile failures with partial coverage instead of throwing', async () => {
    const requested: string[] = [];
    // Clapham's tile plus its neighbours, which the fake server doesn't have.
    const box = bboxAround({ lat: 51.46, lng: -0.147 }, 1200);
    const { polygons, failed, tileCount, coverage } = await loadGreenPolygons(box, {
      fetch: fakeFetch(requested),
      urlTemplate: template,
    });
    expect(requested.every((u) => u.startsWith('https://tiles.example/planet/20990101/'))).toBe(
      true,
    );
    expect(polygons.length).toBeGreaterThan(0);
    expect(failed.length).toBe(requested.length - 1);
    expect(failed[0]).toMatchObject({ status: 404 });
    expect(coverage).toBeCloseTo(1 / tileCount);
  });

  it('times out a slow tile and keeps the rest', async () => {
    const box = bboxAround({ lat: 51.5634, lng: -0.165 }, 300);
    const started = Date.now();
    const { polygons, failed, coverage } = await loadGreenPolygons(box, {
      fetch: fakeFetch([], { hang: [HEATH_NORTH] }),
      urlTemplate: template,
      timeoutMs: 50,
    });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(failed).toEqual([{ tile: HEATH_NORTH, message: 'timeout', status: undefined }]);
    expect(coverage).toBe(0.5);
    expect(new Set(polygons.map((p) => p.properties.tile))).toEqual(new Set(['14/8184/5444']));
  });

  it('throws TileLoadError when TileJSON is unavailable, and retries next time', async () => {
    let up = false;
    const flaky: FetchLike = async () =>
      up ? respond(200, undefined, { tiles: [template] }) : respond(503);
    await expect(fetchTileUrlTemplate(flaky, tileJsonUrl)).rejects.toBeInstanceOf(TileLoadError);
    await expect(
      loadGreenPolygons(bboxAround({ lat: 51.46, lng: -0.147 }, 100), {
        fetch: flaky,
        tileJsonUrl,
      }),
    ).rejects.toThrow('TileJSON request failed');
    up = true;
    await expect(fetchTileUrlTemplate(flaky, tileJsonUrl)).resolves.toBe(template);
  });

  it('rejects a TileJSON with no template', async () => {
    const odd: FetchLike = async () => respond(200, undefined, { tiles: [] });
    await expect(fetchTileUrlTemplate(odd, tileJsonUrl)).rejects.toThrow('no tile URL template');
  });
});
