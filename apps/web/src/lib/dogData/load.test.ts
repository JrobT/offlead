import { dogGreenFromTile, lngLatToTile, type BBox } from '@offlead/core';
import { encodeMvtTile } from '@offlead/core/mvt';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DogDataUrls } from './config';
import { buildGreenArchive, buildPinsArchive, rangeResponse } from './fixture';
import { clearDogDataCache, loadDogData, type TileSource } from './load';

beforeEach(() => clearDogDataCache());
afterEach(() => vi.unstubAllGlobals());

// Clapham Common, London: where the test fixtures are.
const AT: [number, number] = [-0.1475, 51.4588];
const near = (dx: number, dy: number): [number, number] => [
  AT[0] + dx / 69_300,
  AT[1] + dy / 111_195,
];
const BBOX: BBox = [AT[0] - 0.003, AT[1] - 0.003, AT[0] + 0.003, AT[1] + 0.003];
const URLS: DogDataUrls = {
  pins: 'https://data.test/dog/pins-gb.pmtiles',
  green: 'https://data.test/dog/green-gb.pmtiles',
  access: 'https://data.test/dog/access-gb.pmtiles',
  host: 'data.test',
};

/** A stand-in archive source holding the tiles of a real archive's data, counting requests. */
function source(
  bounds: BBox,
  tiles: Map<string, Uint8Array>,
  calls: { tile: number; header: number },
): TileSource {
  return {
    async header() {
      calls.header++;
      return { bounds, maxZoom: 14 };
    },
    async tile(z, x, y) {
      calls.tile++;
      return tiles.get(`${z}/${x}/${y}`);
    },
  };
}

const pinTile = (id: string, at: [number, number], type = 'water') => {
  const tile = lngLatToTile(at[0], at[1], 14);
  return {
    key: `14/${tile.x}/${tile.y}`,
    data: gzipSync(
      encodeMvtTile(tile, {
        pins: [{ geometry: { type: 'Point', coordinates: at }, properties: { id, type } }],
      }),
    ),
  };
};

describe('loadDogData with a stand-in source', () => {
  it('reads pins and green for the tiles covering the area', async () => {
    const calls = { tile: 0, header: 0 };
    const pin = pinTile('osm:n1', near(10, 10));
    const green = (() => {
      const tile = lngLatToTile(AT[0], AT[1], 14);
      const ring = [
        near(-100, -100),
        near(100, -100),
        near(100, 100),
        near(-100, 100),
        near(-100, -100),
      ];
      return {
        key: `14/${tile.x}/${tile.y}`,
        data: gzipSync(
          encodeMvtTile(tile, {
            green: [
              {
                geometry: { type: 'Polygon', coordinates: [ring] },
                properties: { park_id: 'osm:w5', kind: 'park', source: 'osm' },
              },
            ],
          }),
        ),
      };
    })();
    const sources: Record<string, TileSource> = {
      [URLS.pins]: source([-1, 50, 1, 52], new Map([[pin.key, pin.data]]), calls),
      [URLS.green]: source([-1, 50, 1, 52], new Map([[green.key, green.data]]), calls),
    };
    const data = await loadDogData(BBOX, URLS, { open: async (url) => sources[url]! });
    expect(data.pins.map((p) => p.id)).toEqual(['osm:n1']);
    expect(data.green.map((g) => g.properties.parkId)).toEqual(['osm:w5']);
    expect(calls.tile).toBeGreaterThan(0);
  });

  it('reads the new pin types and the dog rules from the pins archive, in one read of each tile', async () => {
    const calls = { tile: 0, header: 0 };
    const tile = lngLatToTile(AT[0], AT[1], 14);
    const data = gzipSync(
      encodeMvtTile(tile, {
        pins: [
          {
            geometry: { type: 'Point', coordinates: near(10, 10) },
            properties: { id: 'osm:n7', type: 'vet', name: 'Paws Vets' },
          },
        ],
        rules: [
          {
            geometry: {
              type: 'LineString',
              coordinates: [near(-50, 0), near(50, 0)],
            },
            properties: { id: 'osm:w8', rule: 'leashed' },
          },
        ],
      }),
    );
    const only = source([-1, 50, 1, 52], new Map([[`14/${tile.x}/${tile.y}`, data]]), calls);
    const got = await loadDogData(BBOX, URLS, {
      open: async (url) => (url === URLS.pins ? only : source([-1, 50, 1, 52], new Map(), calls)),
    });
    expect(got.pins.map((p) => [p.id, p.type, p.name])).toEqual([['osm:n7', 'vet', 'Paws Vets']]);
    expect(got.rules.map((r) => [r.properties.id, r.properties.rule])).toEqual([
      ['osm:w8', 'leashed'],
    ]);
  });

  it('reads nothing without a base URL: no requests at all', async () => {
    const open = vi.fn();
    expect(await loadDogData(BBOX, null, { open })).toEqual({ pins: [], green: [], rules: [] });
    expect(open).not.toHaveBeenCalled();
  });

  it('reads no tile when the area is outside the archive (Paris, for a Great Britain build)', async () => {
    const calls = { tile: 0, header: 0 };
    const gb: BBox = [-8, 49.8, 2, 61];
    const open = async () => source(gb, new Map(), calls);
    const paris: BBox = [2.28, 48.84, 2.4, 48.9];
    expect(await loadDogData(paris, URLS, { open })).toEqual({ pins: [], green: [], rules: [] });
    expect(calls.tile).toBe(0);
    expect(calls.header).toBe(2);
  });

  it('keeps decoded tiles, so a shuffle over the same area reads nothing again', async () => {
    const calls = { tile: 0, header: 0 };
    const pin = pinTile('osm:n1', near(10, 10));
    const open = async () => source([-1, 50, 1, 52], new Map([[pin.key, pin.data]]), calls);
    await loadDogData(BBOX, URLS, { open });
    const first = calls.tile;
    expect(first).toBeGreaterThan(0);
    const again = await loadDogData(BBOX, URLS, { open });
    expect(calls.tile).toBe(first);
    expect(again.pins).toHaveLength(1);
  });

  it('carries on without data when the archive or a tile fails', async () => {
    const broken: TileSource = {
      header: async () => {
        throw new Error('offline');
      },
      tile: async () => undefined,
    };
    expect(await loadDogData(BBOX, URLS, { open: async () => broken })).toEqual({
      pins: [],
      green: [],
      rules: [],
    });
    const badTile: TileSource = {
      header: async () => ({ bounds: [-1, 50, 1, 52], maxZoom: 14 }),
      tile: async () => {
        throw new Error('range failed');
      },
    };
    expect(await loadDogData(BBOX, URLS, { open: async () => badTile })).toEqual({
      pins: [],
      green: [],
      rules: [],
    });
    expect(
      await loadDogData(BBOX, URLS, { open: async () => Promise.reject(new Error('x')) }),
    ).toEqual({
      pins: [],
      green: [],
      rules: [],
    });
  });

  it('rejects when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const calls = { tile: 0, header: 0 };
    const open = async () => source([-1, 50, 1, 52], new Map(), calls);
    await expect(loadDogData(BBOX, URLS, { open, signal: controller.signal })).rejects.toThrow(
      /abort/i,
    );
  });
});

describe('loadDogData over HTTP range requests, from local archives only', () => {
  it('reads the pins and the counted green out of real PMTiles archives', async () => {
    const pins = buildPinsArchive([
      { id: 'osm:n1', type: 'water', at: near(10, 10), name: 'Tap' },
      { id: 'osm:n2', type: 'dog_bin', at: near(-50, 20) },
      { id: 'osm:n3', type: 'bin', at: near(20, 20) },
    ]);
    const ring = [
      near(-100, -100),
      near(100, -100),
      near(100, 100),
      near(-100, 100),
      near(-100, -100),
    ];
    const green = buildGreenArchive([
      { parkId: 'osm:w5', kind: 'park', ring },
      { parkId: 'os:{X}', kind: 'cemetery', ring, source: 'os' },
    ]);
    const archives: Record<string, Uint8Array> = { [URLS.pins]: pins, [URLS.green]: green };
    const requested: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requested.push(url);
      const archive = archives[url];
      if (!archive) return new Response('not found', { status: 404 });
      const range = new Headers(init?.headers).get('range');
      const { status, headers, body } = rangeResponse(archive, range);
      return new Response(body.slice().buffer as ArrayBuffer, { status, headers });
    });
    const data = await loadDogData(BBOX, URLS);
    expect(data.pins.map((p) => [p.id, p.type, p.name])).toEqual([
      ['osm:n1', 'water', 'Tap'],
      ['osm:n2', 'dog_bin', undefined],
    ]);
    expect(data.green.map((g) => g.properties.parkId)).toEqual(['osm:w5']);
    expect(dogGreenFromTile).toBeTypeOf('function');
    // Only the two configured local archives were touched.
    expect(new Set(requested)).toEqual(new Set([URLS.pins, URLS.green]));
  });
});
