import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AreaLoadAborted,
  clearAreaContextCache,
  contextFromTile,
  loadAreaContext,
  parkIdFromFeatureId,
} from './areaContext';
import { decodeTileLayers, tileUrl, type BBox, type FetchLike, type TileId } from './tiles';

const FIXTURES = new URL('../test-fixtures/', import.meta.url);
const CLAPHAM: TileId = { z: 14, x: 8185, y: 5451 };
const TEMPLATE = 'https://tiles.example/planet/{z}/{x}/{y}.pbf';
const gz = (tile: TileId) =>
  readFileSync(new URL(`${tile.z}-${tile.x}-${tile.y}.pbf.gz`, FIXTURES));
// A box well inside the Clapham tile, so exactly one tile covers it.
const BOX: BBox = [-0.15, 51.456, -0.145, 51.462];

beforeEach(() => clearAreaContextCache());

function fakeFetch(handler: (url: string) => { status: number; body?: Uint8Array | object }) {
  const calls: string[] = [];
  const fetch: FetchLike = async (url) => {
    calls.push(url);
    const { status, body } = handler(url);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      arrayBuffer: async () => {
        const bytes = body instanceof Uint8Array ? body : new Uint8Array();
        return new Uint8Array(bytes).buffer;
      },
    };
  };
  return { fetch, calls };
}

describe('parkIdFromFeatureId', () => {
  it('reads OpenMapTiles ids as osmId × 10 + element type', () => {
    expect(parkIdFromFeatureId(12900653)).toBe('osm:r1290065'); // Clapham Common, a relation
    expect(parkIdFromFeatureId(3214478572)).toBe('osm:w321447857'); // Queenstown Green, a way
    expect(parkIdFromFeatureId(51)).toBe('osm:n5');
    expect(parkIdFromFeatureId(10)).toBeUndefined();
    expect(parkIdFromFeatureId(1234)).toBeUndefined();
    expect(parkIdFromFeatureId('12900653')).toBeUndefined();
  });
});

describe('contextFromTile (real Clapham tile)', () => {
  const data = gunzipSync(gz(CLAPHAM));
  const context = contextFromTile(data, CLAPHAM);

  it('keeps roads with traffic and leaves out paths, service roads and rail', () => {
    const decoded = decodeTileLayers(data, CLAPHAM, ['transportation']).transportation!;
    const kept = decoded.filter((f) =>
      ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'busway'].includes(
        String(f.properties?.class),
      ),
    );
    expect(context.roads.length).toBeGreaterThan(50);
    expect(context.roads.length).toBeLessThanOrEqual(kept.length * 4);
    expect(decoded.length).toBeGreaterThan(kept.length); // paths and service roads exist
  });

  it('finds named parks with their park ids, and named ponds', () => {
    const common = context.places.find((p) => p.name === 'Clapham Common');
    expect(common).toMatchObject({ kind: 'park', parkId: 'osm:r1290065', featureId: 12900653 });
    expect(context.places.find((p) => p.name === 'Mount Pond')?.kind).toBe('water');
    expect(context.places.every((p) => p.name.length > 0)).toBe(true);
  });

  it('decodes the same green polygons as the green loader', () => {
    expect(context.green.length).toBeGreaterThan(20);
    expect(context.green.some((g) => g.properties.featureId === 12900653)).toBe(true);
  });

  it('returns nothing for an empty tile', () => {
    expect(contextFromTile(new Uint8Array(), CLAPHAM)).toEqual({
      green: [],
      roads: [],
      places: [],
    });
  });
});

describe('loadAreaContext', () => {
  it('fetches and decodes each tile once, then serves it from memory', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: gz(CLAPHAM) }));
    const first = await loadAreaContext(BOX, { fetch, urlTemplate: TEMPLATE });
    expect(calls).toEqual([tileUrl(TEMPLATE, CLAPHAM)]);
    expect(first.coverage).toBe(1);
    expect(first.places.some((p) => p.name === 'Clapham Common')).toBe(true);
    const again = await loadAreaContext(BOX, { fetch, urlTemplate: TEMPLATE });
    expect(calls).toHaveLength(1);
    expect(again.green.length).toBe(first.green.length);
  });

  it('reads the template from the TileJSON when none is given', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith('/tiles.json')
        ? { status: 200, body: { tiles: [TEMPLATE] } }
        : { status: 200, body: gz(CLAPHAM) },
    );
    await loadAreaContext(BOX, { fetch, tileJsonUrl: 'https://tiles.example/tiles.json' });
    expect(calls).toEqual(['https://tiles.example/tiles.json', tileUrl(TEMPLATE, CLAPHAM)]);
  });

  it('reports failed tiles as lower coverage instead of throwing', async () => {
    const wide: BBox = [-0.16, 51.456, -0.14, 51.462]; // two tiles side by side
    const { fetch } = fakeFetch((url) =>
      url.includes('/8185/') ? { status: 200, body: gz(CLAPHAM) } : { status: 503 },
    );
    const out = await loadAreaContext(wide, { fetch, urlTemplate: TEMPLATE });
    expect(out.tileCount).toBe(2);
    expect(out.coverage).toBe(0.5);
    expect(out.failed[0]).toMatchObject({ status: 503 });
  });

  it('treats 204 as an empty tile (open sea)', async () => {
    const { fetch } = fakeFetch(() => ({ status: 204 }));
    const out = await loadAreaContext(BOX, { fetch, urlTemplate: TEMPLATE });
    expect(out).toMatchObject({ green: [], roads: [], places: [], coverage: 1 });
  });

  it('rejects with AreaLoadAborted when aborted', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: gz(CLAPHAM) }));
    const signal = { aborted: true };
    await expect(loadAreaContext(BOX, { fetch, urlTemplate: TEMPLATE, signal })).rejects.toThrow(
      AreaLoadAborted,
    );
    expect(calls).toEqual([]);
  });
});
